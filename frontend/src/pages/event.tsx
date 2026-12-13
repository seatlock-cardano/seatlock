import {
  type EventDetails,
  isWellFormed,
  MAX_BATCH,
  REASON_LIMIT,
  reasonProblem,
  unregisterEnd,
  type Revenue,
  type Seat,
  type SeatLockEvent,
  seatPrice,
} from "seatlock-off-chain";

import { Cover, priceLabel, seatsLeft } from "../components/event-card";
import { PinMap } from "../components/map";
import { Copy, Empty, Icon, Pending, Qr, Share, Ticket } from "../components/ui";
import { useState } from "react";

import { Field } from "../components/form";
import { useApp, useChain, useNow } from "../lib/app";
import { text } from "../lib/input";
import { calendarFile, download, fileName } from "../lib/calendar";
import { faucetUrl } from "../lib/chain";
import { type EventView, loadEvent } from "../lib/data";
import { directionsUrl } from "../lib/geo";
import { ada, adaUnit, clock, duration, moment, percent, plural, shorten, span } from "../lib/format";
import { attendanceNeeded, decisionEnd, moneyOf, phaseLabel, phaseOf, reviewEnd } from "../lib/phase";
import { href, link } from "../lib/routes";
import { placeOf, townOf } from "../lib/where";

/** An event while it loads, or if it can't be found. Null once there is one. */
export function EventState({
  loaded: { data, problem, reload },
}: {
  loaded: { data?: EventView | null; problem?: unknown; reload: () => void };
}) {
  if (data === undefined) {
    return (
      <main className="band" tabIndex={-1}>
        <Pending problem={problem} reload={reload} />
      </main>
    );
  }
  return (
    <main className="band" tabIndex={-1}>
      <Empty title="We can’t find that event">
        <p>If it was only just created, give it a minute. Otherwise, check the link.</p>
        <div className="buttons">
          <button type="button" onClick={reload}>
            Look again
          </button>
          <a className="button" href={href.home}>
            See all events
          </a>
        </div>
      </Empty>
    </main>
  );
}

export function EventPage({ eventId }: { eventId: string }) {
  const { wallet } = useApp();
  const now = useNow();
  const loaded = useChain(`event:${eventId}`, (chain) => loadEvent(chain, eventId));
  const { data } = loaded;
  if (!data) return <EventState loaded={loaded} />;

  const { event, details, seats, revenue } = data;
  const { record } = event;
  const phase = phaseOf(record, now);
  const money = moneyOf(record, now);
  const isOrganizer = wallet?.keyHash === record.organizer;
  const mine = seats.filter((seat) => seat.attendeeKeyHash === wallet?.keyHash);
  const isGuest = wallet !== null && record.guests.includes(wallet.keyHash);

  return (
    <main className="band event" tabIndex={-1}>
      {isOrganizer && (
        <div className="notice row">
          <p>You’re hosting this event. This is the page your guests see.</p>
          <a className="button" href={href.manage(eventId)}>
            Manage event
          </a>
        </div>
      )}
      <div className="event-cover">
        <Cover seed={eventId} color={details.cover} image={details.image} />
        <span className={`pill ${phase}`}>{phaseLabel(record, now)}</span>
      </div>
      <div className="columns">
        <div className="main-column">
          <div>
            <h1>{record.name}</h1>
            {details.host && <p className="host">Hosted by {details.host}</p>}
          </div>
          <ul className="facts">
            <li>
              <Icon name="calendar" size={24} />
              <span>
                <strong>{span(record.eventStart, record.eventEnd)}</strong>
                {(phase === "open" || phase === "checkin") && (
                  <CalendarButton event={event} details={details} />
                )}
              </span>
            </li>
            <li>
              <Icon name={details.online ? "online" : "pin"} size={24} />
              <Where details={details} />
            </li>
            {details.link && (
              <li>
                <Icon name="link" size={24} />
                <span>
                  <a href={details.link} target="_blank" rel="noreferrer nofollow">
                    {new URL(details.link).host}
                  </a>
                </span>
              </li>
            )}
          </ul>
          {details.location && !details.online && (
            <div className="where-map">
              <PinMap
                point={details.location}
                area={details.location.approximate}
                label="Where the event is, on a map"
              />
              <Directions details={details} />
            </div>
          )}
          {mine.map((seat) => (
            <MySeat
              key={`${seat.ref.txHash}${seat.ref.outputIndex}`}
              event={event}
              details={details}
              seat={seat}
            />
          ))}
          {details.description && (
            <section>
              <h2>About</h2>
              <p className="prose">{details.description}</p>
            </section>
          )}
          <Policy event={event} />
        </div>
        <aside>
          <Register event={event} isGuest={isGuest} />
          {isGuest && <Report event={event} />}
          {money === "refunding" && (seats.length > 0 || revenue.length > 0) && (
            <Refund event={event} seats={seats} revenue={revenue} />
          )}
        </aside>
      </div>
    </main>
  );
}

function Where({ details }: { details: EventDetails }) {
  const { place, location, online } = details;
  const town = townOf(details);
  if (online) {
    return (
      <span>
        <strong>Online</strong>
        {place && <span>{place}</span>}
      </span>
    );
  }
  return (
    <span>
      <strong>{placeOf(details) ?? "Ask the organizer where"}</strong>
      {place && town && !place.includes(details.city ?? town) && <span>{town}</span>}
      {location && !location.approximate && (
        <a href={directionsUrl(location)} target="_blank" rel="noreferrer">
          Get directions
        </a>
      )}
    </span>
  );
}

/** Under the map: the way there, in the guest's own maps app. */
function Directions({ details }: { details: EventDetails }) {
  const { location } = details;
  if (!location) return null;
  if (location.approximate) {
    return (
      <p className="map-note">
        The circle shows the area only. The organizer will tell you the exact place: ask them if
        you haven’t heard by the day before.
      </p>
    );
  }
  return (
    <div className="map-note row">
      <p>
        <strong>{placeOf(details) ?? "The pin"}</strong>
        <span className="quiet">Your maps app shows the way from where you are.</span>
      </p>
      <a className="button primary" href={directionsUrl(location)} target="_blank" rel="noreferrer">
        <Icon name="pin" size={18} /> Get directions
      </a>
    </div>
  );
}

function CalendarButton({ event, details }: { event: SeatLockEvent; details: EventDetails }) {
  return (
    <button
      type="button"
      className="text"
      onClick={() =>
        download(`${fileName(event.record.name)}.ics`, "text/calendar", calendarFile(event, details))
      }
    >
      Add to calendar
    </button>
  );
}

type RegisterProps = { event: SeatLockEvent; isGuest: boolean };

function Register({ event, isGuest }: RegisterProps) {
  const { run, wallet } = useApp();
  const now = useNow();
  const { record } = event;
  const phase = phaseOf(record, now);
  // Guests can register until check-in closes.
  const isOpen = phase === "open" || phase === "checkin";
  const isPaid = record.ticketPrice > 0n;
  const total = seatPrice(record);
  const left = seatsLeft(record);
  // The network fee, and the collateral a wallet keeps for later.
  const isShort = wallet !== null && wallet.lovelace < total + 1_500_000n;
  return (
    <div className="panel register">
      <div className="price">
        <strong>{priceLabel(record)}</strong>
        <span className="quiet">
          {isOpen && (left === 0 ? "Full" : `${plural(left, "seat")} left of ${record.capacity}`)}
        </span>
      </div>
      <dl className="bill">
        {isPaid ? (
          <div className="total">
            <dt>Ticket, you pay now</dt>
            <dd>{ada(record.ticketPrice)}</dd>
          </div>
        ) : (
          <div>
            <dt>Deposit, returned when you come</dt>
            <dd>{ada(record.deposit)}</dd>
          </div>
        )}
      </dl>
      {isGuest ? (
        <p className="notice">You have a seat. Your ticket is on this page.</p>
      ) : !isOpen ? (
        <p className="notice">
          {phase === "cancelled" ? "This event was cancelled." : "Registration has closed."}
        </p>
      ) : left === 0 ? (
        <p className="notice">Every seat is taken.</p>
      ) : (
        <>
          <button
            type="button"
            className="primary"
            disabled={isShort}
            onClick={() =>
              run(
                "Reserving your seat",
                (chain, { api }) => chain.seatlockFor(api).register(event),
                "Your seat is reserved, and your ticket is on this page.",
              )
            }
          >
            {wallet === null ? "Connect wallet to reserve" : "Reserve my seat"}
          </button>
          {isShort && (
            <p className="problem">
              Your wallet has {ada(wallet.lovelace)}. You need {ada(total)} and a little for the
              network fee.{" "}
              {faucetUrl && (
                <a href={faucetUrl} target="_blank" rel="noreferrer">
                  Get free {adaUnit}
                </a>
              )}
            </p>
          )}
          <p className="notice quiet">
            One seat per wallet. Book events from people you trust: SeatLock holds the money and
            checks attendance, but it can’t check who the host is.
          </p>
          <ol className="numbered small">
            <li>Pay from your wallet. You get a ticket with a QR code.</li>
            <li>At the door, show your ticket, or scan the door’s screen.</li>
            <li>
              {isPaid
                ? "Confirm with your wallet, and get a badge that proves you came."
                : `Confirm with your wallet: your ${ada(record.deposit)} comes back, with a badge.`}
            </li>
          </ol>
        </>
      )}
      <Share title={record.name} url={link(href.event(event.eventId))} />
    </div>
  );
}

/** A guest tells SeatLock something went wrong: the host isn't paid without the admin. */
function Report({ event }: { event: SeatLockEvent }) {
  const { run, wallet } = useApp();
  const now = useNow();
  const { record } = event;
  const money = moneyOf(record, now);
  const reported = wallet !== null && record.reports.includes(wallet.keyHash);
  if (money === "confirmed" || money === "refunding" || money === "deciding") return null;
  return (
    <div className="panel">
      <h2>Something wrong?</h2>
      {reported ? (
        <p>
          You reported a problem. The host isn’t paid unless the SeatLock admin decides the event
          really happened.
        </p>
      ) : (
        <>
          <p>
            If the event didn’t happen, or wasn’t what was promised, tell us before{" "}
            {moment(reviewEnd(record))}. Then the host isn’t paid unless the SeatLock admin decides
            it really happened.
          </p>
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (!confirm("Report a problem with this event? Everyone can see reports on chain.")) return;
              run(
                "Reporting a problem",
                (chain, { api }) => chain.seatlockFor(api).report(event),
                "Your report is recorded. The admin will look at this event.",
              );
            }}
          >
            Report a problem
          </button>
        </>
      )}
    </div>
  );
}

function Policy({ event }: { event: SeatLockEvent }) {
  const now = useNow();
  const { record } = event;
  const isPaid = record.ticketPrice > 0n;
  const recipient =
    record.beneficiary.hash === record.organizer ? "the host" : "someone the host chose";
  const needed = attendanceNeeded(record.guests.length);
  const checkIn = (
    <>
      Check in between {moment(record.eventStart)} and {clock(record.claimDeadline)}
      {new Date(record.eventStart).toDateString() !==
        new Date(record.claimDeadline).toDateString() &&
        ` on ${moment(record.claimDeadline).split(", ").slice(0, -1).join(", ")}`}
      .
    </>
  );
  return (
    <section>
      <h2>Your money</h2>
      <p className={`pill money-${moneyOf(record, now)}`}>{moneyText(event, now)}</p>
      <dl>
        <div>
          <dt>If you come</dt>
          <dd>
            {isPaid ? "You get a badge that proves you came." : `You get ${ada(record.deposit)} back, and a badge.`}{" "}
            {checkIn}
          </dd>
        </div>
        <div>
          <dt>If you don’t</dt>
          <dd>
            {isPaid
              ? "You lose your ticket."
              : `The host gets your deposit, less a ${percent(record.forfeitFeeBps)} fee.`}
          </dd>
        </div>
        <div>
          <dt>No proof, no money</dt>
          <dd>
            The host is paid only after check-in closes and{" "}
            {duration(reviewEnd(record) - record.claimDeadline)} more pass, if no guest reported a
            problem and at least 60% of guests checked in
            {record.guests.length > 0 &&
              ` (${needed} of the ${plural(record.guests.length, "guest")} registered now)`}. Otherwise
            the SeatLock admin decides. If nobody decides by {moment(decisionEnd(record))}, everyone
            gets their money back.
          </dd>
        </div>
        <div>
          <dt>If you can’t come</dt>
          <dd>
            Give up your seat until {moment(unregisterEnd(record))}, a day before the event, and say
            why. You get everything back.
          </dd>
        </div>
        <div>
          <dt>If it’s cancelled</dt>
          <dd>
            You get everything back. The host can cancel on SeatLock any time before the event is
            confirmed. If they only tell you, ask them to cancel it here.
          </dd>
        </div>
        {isPaid && (
          <div>
            <dt>Ticket money</dt>
            <dd>
              Once confirmed, paid to {recipient} over {duration(record.vestingDuration)}, less a{" "}
              {percent(record.revenueFeeBps)} fee.
            </dd>
          </div>
        )}
      </dl>
      <p className="quiet">
        A contract on Cardano holds the money and follows these rules. Nobody checks who hosts are,
        so only book events from people you trust. Host {shorten(record.organizer)}.
      </p>
    </section>
  );
}

/** Where the money is now, in a sentence. */
function moneyText({ record }: SeatLockEvent, now: number): string {
  switch (moneyOf(record, now)) {
    case "held":
      return "The money is held by the contract until the event is over.";
    case "review":
      return `Guests can report a problem until ${moment(reviewEnd(record))}.`;
    case "deciding":
      return record.reports.length > 0
        ? "A guest reported a problem: the SeatLock admin decides."
        : "Waiting for confirmation: 60% check-in, or the admin’s decision.";
    case "confirmed":
      return "Confirmed: the event took place, and the host is paid.";
    case "refunding":
      return record.status === "cancelled"
        ? "Cancelled: everyone gets their money back."
        : "Never confirmed: everyone gets their money back.";
  }
}

type MySeatProps = { event: SeatLockEvent; details: EventDetails; seat: Seat; linked?: boolean };

export function MySeat({ event, details, seat, linked }: MySeatProps) {
  const now = useNow();
  const { record } = event;
  const phase = phaseOf(record, now);
  const isValid = isWellFormed(seat, record);
  const money = moneyOf(record, now);
  const canEnter = isValid && (phase === "open" || phase === "checkin");
  // Not on the guest list any more: they gave the seat up.
  const hasLeft = seat.attendeeKeyHash !== null && !record.guests.includes(seat.attendeeKeyHash);
  const canLeave = isValid && record.status === "active" && now < unregisterEnd(record);
  const url = link(href.ticket(event.eventId, seat.ref));
  return (
    <div className="my-seat">
      <Ticket className="seat" stub={canEnter && <Qr text={url} label="Your ticket's QR code" />}>
        <small>Your ticket</small>
        <h3>
          {linked ? <a href={href.event(event.eventId)}>{record.name}</a> : record.name}
        </h3>
        <p>{span(record.eventStart, record.eventEnd)}</p>
        {placeOf(details) && <p>{placeOf(details)}</p>}
        <p className="quiet">
          {hasLeft
            ? "You gave up this seat. Get your money back below."
            : !isValid
            ? "This seat holds the wrong amount, so it can’t be used. You can get it refunded."
            : money === "refunding"
              ? "This event won’t pay its host. Get your money back below."
              : phase === "closed"
                ? "Check-in has closed, and this ticket wasn’t used."
                : phase === "checkin"
                  ? "Check-in is open. Show this code at the door, or scan the door’s screen."
                  : record.deposit > 0n
                    ? `Show this code at the door. ${ada(record.deposit)} comes back to you.`
                    : "Show this code at the door."}
        </p>
        {canEnter && (
          <div className="buttons">
            {phase === "open" && <CalendarButton event={event} details={details} />}
            <Copy className="text" text={url}>
              Copy ticket link
            </Copy>
          </div>
        )}
      </Ticket>
      {(!isValid || (money === "refunding" && linked)) && <Refund event={event} seats={[seat]} />}
      {canLeave && <Leave event={event} seat={seat} />}
    </div>
  );
}

const REASONS = ["I can’t make it on that day.", "My plans changed.", "I’m unwell."];

/** Give up a seat, a day or more ahead, saying why. Then take the money back. */
function Leave({ event, seat }: { event: SeatLockEvent; seat: Seat }) {
  const { run } = useApp();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const { record } = event;
  const problem = reasonProblem(reason);
  if (!open) {
    return (
      <div className="leave">
        <button type="button" className="text" onClick={() => setOpen(true)}>
          Can’t come? Give up your seat
        </button>
        <span className="quiet">Until {moment(unregisterEnd(record))}. You get it all back.</span>
      </div>
    );
  }
  const leave = async () => {
    setTried(true);
    if (problem) return;
    const left = await run(
      "Giving up your seat",
      (chain, { api }) => chain.seatlockFor(api).unregister(event, reason),
      null,
    );
    if (!left) return;
    // The seat is no longer on the list, so the contract refunds it.
    await run(
      "Taking your money back",
      async (chain, { api }) => {
        const seatlock = chain.seatlockFor(api);
        const now = await seatlock.getEvent(event.eventId);
        if (now === null) throw new Error("The event can’t be found right now. Try again from your tickets.");
        return seatlock.refund(now, [seat]);
      },
      "Your seat is given up, and your money is back in your wallet.",
    );
  };
  return (
    <div className="panel leave-form">
      <h3>Give up your seat</h3>
      <p>
        You get {ada(record.deposit + record.ticketPrice)} back, and the host can give your seat to
        someone else. Your wallet asks you to approve twice: once to leave, once for the refund.
      </p>
      <div className="chips">
        {REASONS.map((preset) => (
          <button key={preset} type="button" aria-pressed={reason === preset} onClick={() => setReason(preset)}>
            {preset}
          </button>
        ))}
      </div>
      <Field
        id="leave-reason"
        label="Why can’t you come?"
        value={reason}
        onChange={setReason}
        rows={3}
        guard={text(REASON_LIMIT)}
        limit={REASON_LIMIT}
        problem={problem ?? undefined}
        tried={tried}
        hint="The host reads it. It is public on Cardano for good: don’t write anything private."
      />
      <div className="buttons">
        <button type="button" className="primary" onClick={leave}>
          Give up my seat
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Keep it
        </button>
      </div>
    </div>
  );
}

type RefundProps = { event: SeatLockEvent; seats: Seat[]; revenue?: Revenue[] };

export function Refund({ event, seats, revenue = [] }: RefundProps) {
  const { run, wallet } = useApp();
  const isMine = (item: { attendee: string }) => item.attendee === wallet?.address;
  // Your own first: anyone can send the refund, and it pays everyone.
  const mineFirst = <T extends { attendee: string }>(items: T[]) =>
    items.slice().sort((a, b) => Number(isMine(b)) - Number(isMine(a)));
  const batchSeats = mineFirst(seats).slice(0, MAX_BATCH);
  const batchRevenue = mineFirst(revenue).slice(0, MAX_BATCH - batchSeats.length);
  const count = batchSeats.length + batchRevenue.length;
  const allMine = batchSeats.every(isMine) && batchRevenue.every(isMine);
  if (count === 0) return null;
  return (
    <div className="action">
      <button
        type="button"
        className="primary"
        onClick={() =>
          run(
            "Sending refunds",
            (chain, { api }) => chain.seatlockFor(api).refund(event, batchSeats, batchRevenue),
            allMine ? "Your money is back in your wallet." : "The refunds are on their way.",
          )
        }
      >
        {allMine ? "Get my money back" : `Refund ${plural(count, "payment")}`}
      </button>
      {!allMine && (
        <p className="quiet">
          Anyone can send these and pay the network fee. Each guest gets their own money back.
        </p>
      )}
    </div>
  );
}
