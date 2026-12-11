import { useState } from "react";

import { EventCard } from "../components/event-card";
import { Check, Empty, Icon, Pending, Ticket } from "../components/ui";
import { useChain, useNow } from "../lib/app";
import { type EventSummary, loadSummaries } from "../lib/data";
import { phaseOf } from "../lib/phase";
import { href } from "../lib/routes";

const FILTERS = [
  ["upcoming", "Upcoming"],
  ["free", "Free"],
  ["paid", "Paid"],
  ["past", "Past"],
] as const;
type Filter = (typeof FILTERS)[number][0];

export function HomePage() {
  return (
    <main tabIndex={-1}>
      <section className="hero band">
        <div>
          <h1>
            Lock a deposit.
            <br />
            Show up. Get it back.
          </h1>
          <p>
            Events people actually turn up to. Guests leave a small deposit in ADA, and get it back
            when they check in.
          </p>
          <div className="buttons">
            <a
              className="button on-blue"
              href="#events"
              onClick={(click) => {
                click.preventDefault();
                document.getElementById("events")?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              Find an event
            </a>
            <a className="button ghost" href={href.create}>
              Host an event
            </a>
          </div>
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
        <h2>What happens to your deposit</h2>
        <div className="three">
          <div>
            <h3>You come</h3>
            <p>You get it back at the door, with a badge that proves you were there.</p>
          </div>
          <div>
            <h3>You don’t come</h3>
            <p>It goes to the event, which held a seat for you.</p>
          </div>
          <div>
            <h3>The event is cancelled</h3>
            <p>You get everything back. The organizer can’t keep it.</p>
          </div>
        </div>
        <a href={href.how}>See how it works</a>
      </section>
    </main>
  );
}

function matches({ event, details }: EventSummary, filter: Filter, search: string, now: number) {
  const { record } = event;
  // Unlisted events are found by their link only.
  if (details.unlisted || record.status === "cancelled") return false;
  const isPast = phaseOf(record, now) === "closed";
  if (isPast !== (filter === "past")) return false;
  if (filter === "free" && record.ticketPrice > 0n) return false;
  if (filter === "paid" && record.ticketPrice === 0n) return false;
  const text = [record.name, details.place, details.host].join(" ").toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

function Events() {
  const { data, problem, reload } = useChain("events", loadSummaries);
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [search, setSearch] = useState("");
  const shown = data
    ?.filter((summary) => matches(summary, filter, search, now))
    .sort((a, b) => {
      const order = a.event.record.eventStart - b.event.record.eventStart;
      return filter === "past" ? -order : order;
    });
  return (
    <section className="band" id="events">
      <div className="section-head">
        <h2>Events</h2>
        {data && data.length > 0 && (
          <div className="filters">
            <label className="search">
              <Icon name="search" />
              <span className="hidden">Search events</span>
              <input
                type="search"
                placeholder="Name or place"
                value={search}
                onChange={({ target }) => setSearch(target.value)}
              />
            </label>
            <div className="segments" role="group" aria-label="Which events">
              {FILTERS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {!shown && <Pending problem={problem} reload={reload} shape="cards" />}
      {shown?.length === 0 &&
        (search || filter !== "upcoming" ? (
          <Empty title="No events match">
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilter("upcoming");
              }}
            >
              Show upcoming events
            </button>
          </Empty>
        ) : (
          <Empty title="No upcoming events yet">
            <p>Host the first one. It takes about two minutes.</p>
            <a className="button primary" href={href.create}>
              Create an event
            </a>
          </Empty>
        ))}
      <div className="cards">
        {shown?.map((summary) => (
          <EventCard key={summary.event.eventId} summary={summary} now={now} />
        ))}
      </div>
    </section>
  );
}
