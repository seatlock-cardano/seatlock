import type { SeatLockEvent } from "seatlock-off-chain";

import { Check, Pending, Ticket } from "../components/ui";
import { useChain, useNow } from "../lib/app";
import { ada, clock, day } from "../lib/format";
import { phaseLabel, phaseOf } from "../lib/phase";
import { href } from "../lib/routes";

export function HomePage() {
  return (
    <main>
      <section className="hero band">
        <div>
          <h1>
            Lock a deposit.
            <br />
            Show up. Get it back.
          </h1>
          <p>
            Reserve your place with ADA. Check in at the door and the contract sends it straight
            back, with a badge to prove you came.
          </p>
          <a className="button" href={href.create}>
            Create an event
          </a>
        </div>
        <div className="stack-art" aria-hidden="true">
          <Ticket className="t3">&nbsp;</Ticket>
          <Ticket className="t2">&nbsp;</Ticket>
          <Ticket className="t1" stub={<Check size={76} />}>
            <small>Your seat</small>
            <strong>10 ADA</strong>
            <em>Deposit returned</em>
          </Ticket>
        </div>
      </section>
      <Events />
      <section className="outcomes band">
        <h2>Three things can happen to your deposit</h2>
        <div className="three">
          <div>
            <h3>You check in</h3>
            <p>It comes back to your wallet at the door, along with a badge NFT.</p>
          </div>
          <div>
            <h3>You don’t show up</h3>
            <p>It goes to the organizer, who held a place for you.</p>
          </div>
          <div>
            <h3>The event is cancelled</h3>
            <p>You get everything back. Nobody can stop the refund.</p>
          </div>
        </div>
      </section>
    </main>
  );
}

function Events() {
  const { data, problem, reload } = useChain("events", (chain) =>
    chain.seatlockFor().listEvents(),
  );
  const now = useNow();
  const order = (event: SeatLockEvent) => {
    const phase = phaseOf(event.record, now);
    const isOver = phase === "closed" || phase === "cancelled";
    return isOver ? 1e14 - event.record.eventStart / 1e3 : event.record.eventStart;
  };
  const events = data?.slice().sort((a, b) => order(a) - order(b));
  return (
    <section className="band" id="events">
      <h2>Events</h2>
      {!events && <Pending problem={problem} reload={reload} />}
      {events?.length === 0 && (
        <div className="notice">
          <p>No events yet. Yours could be the first.</p>
          <a className="button" href={href.create}>
            Create an event
          </a>
        </div>
      )}
      <div className="events">
        {events?.map((event) => (
          <EventTicket key={event.eventId} event={event} now={now} />
        ))}
      </div>
    </section>
  );
}

export function EventTicket({ event, now }: { event: SeatLockEvent; now: number }) {
  const { record, eventId } = event;
  const phase = phaseOf(record, now);
  return (
    <a className={`event-link ${phase}`} href={href.event(eventId)}>
      <Ticket
        stub={
          <>
            <strong>{ada(record.deposit + record.ticketPrice)}</strong>
            <span>{record.ticketPrice > 0n ? "ticket and deposit" : "refundable deposit"}</span>
          </>
        }
      >
        <small>
          {day(record.eventStart)}, {clock(record.eventStart)}
        </small>
        <h3>{record.name}</h3>
        <span className="phase">{phaseLabel(record, now)}</span>
      </Ticket>
    </a>
  );
}
