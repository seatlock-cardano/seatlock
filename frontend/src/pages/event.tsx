import { isWellFormed, MAX_BATCH, type Seat, type SeatLockEvent, seatPrice } from "seatlock-off-chain";
import { useState } from "react";

import { Copy, Pending, Qr, Ticket } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { ada, duration, moment, percent, shorten, span } from "../lib/format";
import { phaseLabel, phaseOf } from "../lib/phase";
import { href, link } from "../lib/routes";
import { doorKeys } from "../lib/storage";

export function EventPage({ eventId }: { eventId: string }) {
  const { wallet } = useApp();
  const now = useNow();
  const { data, problem, reload } = useChain(`event:${eventId}`, async (chain) => {
    const seatlock = chain.seatlockFor();
    const event = await seatlock.getEvent(eventId);
    if (event === null) return null;
    const [seats, revenue] = await Promise.all([
      seatlock.listSeats(event),
      seatlock.listRevenue(event),
    ]);
    return { event, seats, revenue };
  });

  if (data === undefined) {
    return (
      <main className="band">
        <Pending problem={problem} reload={reload} />
      </main>
    );
  }
  if (data === null) {
    return (
      <main className="band">
        <h1>Event not found</h1>
        <p>
          If it was just created, it may take a minute to appear. <a href={href.home}>See all events</a>
        </p>
      </main>
    );
  }

  const { event, seats, revenue } = data;
  const { record } = event;
  const phase = phaseOf(record, now);
  const isOrganizer = wallet?.keyHash === record.organizer;
  const mine = seats.filter((seat) => seat.attendeeKeyHash === wallet?.keyHash);
  const valid = seats.filter((seat) => isWellFormed(seat, record));

  return (
    <main>
      <section className="title band">
        <p className={`phase ${phase}`}>{phaseLabel(record, now)}</p>
        <h1>{record.name}</h1>
        <p>{span(record.eventStart, record.eventEnd)}</p>
      </section>
      <div className="columns band">
        <div className="main-column">
          {mine.map((seat) => (
            <MySeat key={`${seat.ref.txHash}${seat.ref.outputIndex}`} event={event} seat={seat} />
          ))}
          <Facts event={event} taken={valid.length} />
          {isOrganizer && phase !== "cancelled" && (
            <Organizer event={event} seats={seats} revenue={revenue} />
          )}
        </div>
        <aside>
          <Register event={event} mine={mine.length} />
          {phase === "cancelled" && seats.length > 0 && <Refund event={event} seats={seats} />}
        </aside>
      </div>
    </main>
  );
}

function Register({ event, mine }: { event: SeatLockEvent; mine: number }) {
  const { run } = useApp();
  const now = useNow();
  const { record } = event;
  const phase = phaseOf(record, now);
  const isPaid = record.ticketPrice > 0n;
  return (
    <Ticket className="register">
      <small>{isPaid ? "Ticket and refundable deposit" : "Refundable deposit"}</small>
      <strong className="amount">{ada(seatPrice(record))}</strong>
      {isPaid && (
        <p>
          {ada(record.ticketPrice)} ticket, plus a {ada(record.deposit)} deposit you get back at the
          door
        </p>
      )}
      {phase === "open" || phase === "checkin" ? (
        <button
          type="button"
          className="primary"
          onClick={() =>
            run("Reserving your seat", (chain, wallet) =>
              chain.seatlockFor(wallet.api).register(event),
            )
          }
        >
          {mine > 0 ? "Reserve a guest seat" : "Reserve your seat"}
        </button>
      ) : (
        <p>{phase === "cancelled" ? "This event was cancelled." : "Registration is closed."}</p>
      )}
      {(phase === "open" || phase === "checkin") && (
        <p className="quiet">
          Miss the event and you lose {isPaid ? "both" : "it"}. If it is cancelled before it starts,
          you get everything back.
        </p>
      )}
      <Copy text={link(href.event(event.eventId))}>Copy event link</Copy>
    </Ticket>
  );
}

function Facts({ event, taken }: { event: SeatLockEvent; taken: number }) {
  const { record } = event;
  const isPaid = record.ticketPrice > 0n;
  const recipient = record.beneficiary.hash === record.organizer ? "the organizer" : "a beneficiary";
  const rows: [string, string][] = [
    ["Reserved now", `${taken} ${taken === 1 ? "seat" : "seats"}`],
    ["Check-in opens", moment(record.eventStart)],
    ["Check-in closes", moment(record.claimDeadline)],
    ["If you miss it", isPaid ? "Your ticket and deposit become event revenue" : `The organizer gets your deposit, less a ${percent(record.forfeitFeeBps)} fee`],
  ];
  if (isPaid) {
    rows.push([
      "Ticket money",
      `Held until ${moment(record.eventEnd + record.settleDelay)}, then paid to ${recipient} over ${duration(record.vestingDuration)}, less a ${percent(record.revenueFeeBps)} fee`,
    ]);
  }
  rows.push(["Organizer", shorten(record.organizer)], ["Event id", shorten(event.eventId)]);
  return (
    <section>
      <h2>The terms</h2>
      <p>The contract enforces these. Only the organizer can cancel, and only before the start.</p>
      <dl>
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="quiet">
        Anyone can create an event under any name. Check that this link came from the organizer.
      </p>
    </section>
  );
}

export function MySeat({ event, seat }: { event: SeatLockEvent; seat: Seat }) {
  const now = useNow();
  const { record } = event;
  const phase = phaseOf(record, now);
  const isValid = isWellFormed(seat, record);
  const canEnter = isValid && (phase === "open" || phase === "checkin");
  const url = link(href.ticket(event.eventId, seat.ref));
  return (
    <Ticket className="seat" stub={canEnter && <Qr text={url} label="Your ticket's QR code" />}>
      <small>Your seat</small>
      <h3>{record.name}</h3>
      <p>{span(record.eventStart, record.eventEnd)}</p>
      <p>
        {!isValid
          ? "This seat holds the wrong amount, so it can't be used. You can get it refunded."
          : phase === "cancelled"
            ? "Cancelled. Your money is waiting to be refunded."
            : phase === "closed"
              ? "Check-in has closed, so this seat was missed."
              : "Show this code at the door."}
      </p>
      {!isValid && phase !== "cancelled" && <Refund event={event} seats={[seat]} />}
      {canEnter && <Copy text={url}>Copy ticket link</Copy>}
    </Ticket>
  );
}

export function Refund({ event, seats }: { event: SeatLockEvent; seats: Seat[] }) {
  const { run, wallet } = useApp();
  // Your own seats first: anyone can send the refund, and it pays everyone.
  const batch = seats
    .slice()
    .sort((a, b) => Number(b.attendeeKeyHash === wallet?.keyHash) - Number(a.attendeeKeyHash === wallet?.keyHash))
    .slice(0, MAX_BATCH);
  return (
    <div className="action">
      <button
        type="button"
        className="primary"
        onClick={() =>
          run("Refunding", (chain, wallet) => chain.seatlockFor(wallet.api).refund(event, batch))
        }
      >
        {batch.length === 1 ? "Refund 1 seat" : `Refund ${batch.length} seats`}
      </button>
      <p className="quiet">
        Anyone can send this and pay the network fee. Each deposit goes back to its owner.
      </p>
    </div>
  );
}

type OrganizerProps = {
  event: SeatLockEvent;
  seats: Seat[];
  revenue: Awaited<ReturnType<import("seatlock-off-chain").SeatLock["listRevenue"]>>;
};

function Organizer({ event, seats, revenue }: OrganizerProps) {
  const { run } = useApp();
  const now = useNow();
  const [confirming, setConfirming] = useState(false);
  const { record } = event;
  const phase = phaseOf(record, now);
  const doorKey = doorKeys.get(event.eventId);
  const missed = seats.filter((seat) => isWellFormed(seat, record)).slice(0, MAX_BATCH);
  const toSettle = revenue.slice(0, MAX_BATCH);
  const settlesAt = record.eventEnd + record.settleDelay;
  const total = revenue.reduce((sum, item) => sum + item.lovelace, 0n);
  return (
    <section className="organizer">
      <h2>You’re the organizer</h2>

      {(phase === "open" || phase === "checkin") && (
        <div className="action">
          <h3>The door</h3>
          {doorKey ? (
            <>
              <p>
                Open the door scanner on the device that will check people in. The door link gives
                another device the same power, so send it only to your door staff.
              </p>
              <div className="buttons">
                <a className="button" href={href.door(event.eventId)}>
                  Open door scanner
                </a>
                <Copy text={link(href.doorKey(event.eventId, doorKey))}>Copy secret door link</Copy>
              </div>
            </>
          ) : (
            <p>
              The door key is on the device that created this event. Open the event there to get the
              door link.
            </p>
          )}
        </div>
      )}

      {phase === "open" && (
        <div className="action">
          <h3>Cancel</h3>
          <p>Everyone can then get a full refund. This can’t be undone.</p>
          {confirming ? (
            <div className="buttons">
              <button
                type="button"
                className="danger"
                onClick={() => {
                  setConfirming(false);
                  run("Cancelling the event", (chain, wallet) =>
                    chain.seatlockFor(wallet.api).cancelEvent(event),
                  );
                }}
              >
                Yes, cancel the event
              </button>
              <button type="button" onClick={() => setConfirming(false)}>
                Keep it
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(true)}>
              Cancel event
            </button>
          )}
        </div>
      )}

      {phase === "closed" && (
        <div className="action">
          <h3>No-shows</h3>
          {missed.length > 0 ? (
            <>
              <p>
                {seats.length} {seats.length === 1 ? "seat was" : "seats were"} not checked in.
              </p>
              <button
                type="button"
                className="primary"
                onClick={() =>
                  run("Collecting no-shows", (chain, wallet) =>
                    chain.seatlockFor(wallet.api).sweep(event, missed),
                  )
                }
              >
                Collect {missed.length} of {seats.length}
              </button>
            </>
          ) : (
            <p>None to collect.</p>
          )}
        </div>
      )}

      {record.ticketPrice > 0n && (
        <div className="action">
          <h3>Ticket money</h3>
          <p>
            {ada(total)} so far.{" "}
            {now < settlesAt
              ? `You can pay it out from ${moment(settlesAt)}.`
              : `Paying it out starts the payout, spread over ${duration(record.vestingDuration)}.`}
          </p>
          {now >= settlesAt && toSettle.length > 0 && (
            <button
              type="button"
              className="primary"
              onClick={() =>
                run("Paying out ticket money", (chain, wallet) =>
                  chain.seatlockFor(wallet.api).settle(event, toSettle),
                )
              }
            >
              Pay out {toSettle.length} of {revenue.length} tickets
            </button>
          )}
          <p className="quiet">
            Payouts show up in <a href={href.tickets}>My tickets</a>.
          </p>
        </div>
      )}
    </section>
  );
}
