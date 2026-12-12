import {
  type EventDetails,
  isWellFormed,
  MAX_BATCH,
  type Seat,
  type SeatLockEvent,
  seatPrice,
} from "seatlock-off-chain";

import { Cover, priceLabel, seatsLeft } from "../components/event-card";
import { PinMap } from "../components/map";
import { Copy, Empty, Icon, Pending, Qr, Share, Ticket } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { calendarFile, download, fileName } from "../lib/calendar";
import { faucetUrl } from "../lib/chain";
import { type EventView, loadEvent } from "../lib/data";
import { directionsUrl } from "../lib/geo";
import { ada, clock, duration, moment, percent, plural, shorten, span } from "../lib/format";
import { phaseLabel, phaseOf } from "../lib/phase";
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

  const { event, details, seats, valid } = data;
  const { record } = event;
  const phase = phaseOf(record, now);
  const isOrganizer = wallet?.keyHash === record.organizer;
  const mine = seats.filter((seat) => seat.attendeeKeyHash === wallet?.keyHash);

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
        <Cover seed={eventId} color={details.cover} />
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
            <PinMap
              point={details.location}
              area={details.location.approximate}
              label="Where the event is, on a map"
            />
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
          <Register event={event} details={details} mine={mine.length} taken={valid.length} />
          {phase === "cancelled" && seats.length > 0 && <Refund event={event} seats={seats} />}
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
      {location &&
        (location.approximate ? (
          <span className="quiet">The map shows the area. Ask the organizer for the exact place.</span>
        ) : (
          <a href={directionsUrl(location)} target="_blank" rel="noreferrer">
            Get directions
          </a>
        ))}
    </span>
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

type RegisterProps = { event: SeatLockEvent; details: EventDetails; mine: number; taken: number };

function Register({ event, details, mine, taken }: RegisterProps) {
  const { run, wallet } = useApp();
  const now = useNow();
  const { record } = event;
  const phase = phaseOf(record, now);
  const isOpen = phase === "open" || phase === "checkin";
  const isPaid = record.ticketPrice > 0n;
  const total = seatPrice(record);
  const left = phase === "open" ? seatsLeft(details, taken) : null;
  // Once guests check in, nobody can tell how many seats are left.
  const isTooLate = phase === "checkin" && details.capacity !== undefined;
  // The network fee, and the collateral a wallet keeps for later.
  const isShort = wallet !== null && wallet.lovelace < total + 1_500_000n;
  return (
    <div className="panel register">
      <div className="price">
        <strong>{priceLabel(record)}</strong>
        <span className="quiet">
          {left !== null
            ? left === 0
              ? "Full"
              : `${plural(left, "seat")} left`
            : taken > 0 && phase === "open"
              ? `${taken.toLocaleString()} reserved`
              : ""}
        </span>
      </div>
      <dl className="bill">
        {isPaid && (
          <div>
            <dt>Ticket</dt>
            <dd>{ada(record.ticketPrice)}</dd>
          </div>
        )}
        <div>
          <dt>Deposit, returned when you come</dt>
          <dd>{ada(record.deposit)}</dd>
        </div>
        {isPaid && (
          <div className="total">
            <dt>You pay now</dt>
            <dd>{ada(total)}</dd>
          </div>
        )}
      </dl>
      {!isOpen ? (
        <p className="notice">
          {phase === "cancelled" ? "The organizer cancelled this event." : "This event is over."}
        </p>
      ) : left === 0 ? (
        <p className="notice">Every seat is taken.</p>
      ) : isTooLate ? (
        <p className="notice">The event has started, so it’s too late to reserve.</p>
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
            {wallet === null
              ? "Connect wallet to reserve"
              : mine > 0
                ? "Reserve another for a guest"
                : "Reserve my seat"}
          </button>
          {isShort && (
            <p className="problem">
              Your wallet has {ada(wallet.lovelace)}. You need {ada(total)} and a little for the
              network fee.{" "}
              {faucetUrl && (
                <a href={faucetUrl} target="_blank" rel="noreferrer">
                  Get free test ADA
                </a>
              )}
            </p>
          )}
          <p className="notice quiet">
            Only reserve with a host you trust. If they don’t hold the event, and don’t cancel it
            on SeatLock, you don’t get your money back.
          </p>
          <ol className="numbered small">
            <li>Pay from your wallet. You get a ticket with a QR code.</li>
            <li>Show it at the door.</li>
            <li>Get your {ada(record.deposit)} back, and a badge.</li>
          </ol>
        </>
      )}
      <Share title={record.name} url={link(href.event(event.eventId))} />
    </div>
  );
}

function Policy({ event }: { event: SeatLockEvent }) {
  const { record } = event;
  const isPaid = record.ticketPrice > 0n;
  const recipient = record.beneficiary.hash === record.organizer ? "the organizer" : "someone the organizer chose";
  return (
    <section>
      <h2>Your money</h2>
      <dl>
        <div>
          <dt>If you come</dt>
          <dd>
            You get {ada(record.deposit)} back. Check in between {moment(record.eventStart)} and{" "}
            {clock(record.claimDeadline)}
            {new Date(record.eventStart).toDateString() !== new Date(record.claimDeadline).toDateString() &&
              ` on ${moment(record.claimDeadline).split(", ").slice(0, -1).join(", ")}`}
            .
          </dd>
        </div>
        <div>
          <dt>If you don’t</dt>
          <dd>
            {isPaid
              ? "You lose your ticket and your deposit."
              : `The organizer gets your deposit, less a ${percent(record.forfeitFeeBps)} fee.`}
          </dd>
        </div>
        <div>
          <dt>If it’s cancelled</dt>
          <dd>
            You get everything back, if the organizer cancels it on SeatLock before it starts. If
            they only tell you, ask them to cancel it here.
          </dd>
        </div>
        {isPaid && (
          <div>
            <dt>Ticket money</dt>
            <dd>
              Held until {moment(record.eventEnd + record.settleDelay)}, then paid to {recipient} over{" "}
              {duration(record.vestingDuration)}, less a {percent(record.revenueFeeBps)} fee.
            </dd>
          </div>
        )}
      </dl>
      <p className="quiet">
        A contract on Cardano holds the money and follows these rules. Nobody checks who organizers
        are, so only book events from people you trust. Organizer {shorten(record.organizer)}.
      </p>
    </section>
  );
}

type MySeatProps = { event: SeatLockEvent; details: EventDetails; seat: Seat; linked?: boolean };

export function MySeat({ event, details, seat, linked }: MySeatProps) {
  const now = useNow();
  const { record } = event;
  const phase = phaseOf(record, now);
  const isValid = isWellFormed(seat, record);
  const canEnter = isValid && (phase === "open" || phase === "checkin");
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
          {!isValid
            ? "This seat holds the wrong amount, so it can’t be used. You can get it refunded."
            : phase === "cancelled"
              ? "This event was cancelled. Get your money back below."
              : phase === "closed"
                ? "Check-in has closed, and this ticket wasn’t used."
                : phase === "checkin"
                  ? "Check-in is open. Show this code at the door."
                  : `Show this code at the door. ${ada(record.deposit)} comes back to you.`}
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
      {(!isValid || (phase === "cancelled" && linked)) && <Refund event={event} seats={[seat]} />}
    </div>
  );
}

export function Refund({ event, seats }: { event: SeatLockEvent; seats: Seat[] }) {
  const { run, wallet } = useApp();
  const isMine = (seat: Seat) => seat.attendeeKeyHash === wallet?.keyHash;
  // Your own seats first: anyone can send the refund, and it pays everyone.
  const batch = seats
    .slice()
    .sort((a, b) => Number(isMine(b)) - Number(isMine(a)))
    .slice(0, MAX_BATCH);
  const allMine = batch.every(isMine);
  return (
    <div className="action">
      <button
        type="button"
        className="primary"
        onClick={() =>
          run(
            "Sending refunds",
            (chain, { api }) => chain.seatlockFor(api).refund(event, batch),
            allMine ? "Your money is back in your wallet." : "The refunds are on their way.",
          )
        }
      >
        {allMine ? "Get my money back" : `Refund ${plural(batch.length, "seat")}`}
      </button>
      {!allMine && (
        <p className="quiet">
          Anyone can send these and pay the network fee. Each guest gets their own money back.
        </p>
      )}
    </div>
  );
}
