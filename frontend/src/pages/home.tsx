import { useState } from "react";

import { EventCard } from "../components/event-card";
import { EventsMap } from "../components/map";
import { Check, Empty, Icon, Pending, Ticket } from "../components/ui";
import { useChain, useNow } from "../lib/app";
import { type EventSummary, loadSummaries } from "../lib/data";
import { adaUnit, plural } from "../lib/format";
import { findMe, forgetMe, useHere } from "../lib/geo";
import { phaseOf } from "../lib/phase";
import { href } from "../lib/routes";
import { distanceTo, isIn, nearFirst, placeOptions } from "../lib/where";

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
            Events people actually turn up to. Guests leave a small deposit in {adaUnit}, and get it back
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
            <strong>10 {adaUnit}</strong>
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
            <p>It goes to the event, which held a seat for you. At a paid event, you lose the ticket.</p>
          </div>
          <div>
            <h3>The event is cancelled</h3>
            <p>
              You get everything back. And if it never happened, the organizer isn’t paid: no proof,
              no money.
            </p>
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
  const text = [record.name, details.place, details.city, details.country, details.host].join(" ").toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

function Events() {
  const { data, problem, reload } = useChain("events", loadSummaries);
  const now = useNow();
  const here = useHere();
  const [filter, setFilter] = useState<Filter>("upcoming");
  const [search, setSearch] = useState("");
  const [place, setPlace] = useState("");
  const [asMap, setAsMap] = useState(false);
  // What can be picked from doesn't change with the tabs, so a pick never vanishes.
  const listed = data?.filter(({ event, details }) => !details.unlisted && event.record.status !== "cancelled");
  const inFilter = data?.filter((summary) => matches(summary, filter, "", now)) ?? [];
  const shown = data
    ?.filter((summary) => matches(summary, filter, search, now))
    .filter(({ details }) => isIn(details, place, here.point))
    .sort((a, b) => {
      const order = a.event.record.eventStart - b.event.record.eventStart;
      return filter === "past" ? -order : order;
    });
  const cards = (summaries: EventSummary[]) => (
    <div className="cards">
      {summaries.map((summary) => (
        <EventCard
          key={summary.event.eventId}
          summary={summary}
          now={now}
          km={distanceTo(summary.details, here.point)}
        />
      ))}
    </div>
  );
  const mapped = shown?.filter(({ details }) => details.location && !details.online) ?? [];
  // Near the visitor first, unless they are looking for something else.
  const split = here.point && place === "" && filter !== "past" && !asMap;
  const { near, others } = split ? nearFirst(shown ?? [], here.point!) : { near: [], others: [] };
  const reset = () => {
    setSearch("");
    setPlace("");
    setFilter("upcoming");
  };
  return (
    <section className="band" id="events">
      <div className="section-head">
        <h2>Events</h2>
        {data && data.length > 0 && (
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
        )}
      </div>
      {data && data.length > 0 && (
        <>
          <div className="filters">
            <label className="search">
              <Icon name="search" />
              <span className="hidden">Search events</span>
              <input
                type="search"
                placeholder="Name, host or place"
                value={search}
                onChange={({ target }) => setSearch(target.value)}
              />
            </label>
            <PlaceSelect
              summaries={listed ?? []}
              value={place}
              onChange={setPlace}
              isLocated={here.point !== undefined}
            />
            <div className="segments" role="group" aria-label="Show as">
              {["List", "Map"].map((label) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={asMap === (label === "Map")}
                  onClick={() => setAsMap(label === "Map")}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <NearMe
            state={here.state}
            onForget={() => {
              forgetMe();
              if (place.startsWith("near:")) setPlace("");
            }}
          />
        </>
      )}
      {!shown && <Pending problem={problem} reload={reload} shape="cards" />}
      {shown?.length === 0 &&
        (search || place || filter !== "upcoming" ? (
          <Empty title="No events match">
            {place && inFilter.length > 0 && <p>There are events in other places.</p>}
            <div className="buttons">
              {place && (
                <button type="button" className="primary" onClick={() => setPlace("")}>
                  Look everywhere
                </button>
              )}
              <button type="button" onClick={reset}>
                Show all upcoming events
              </button>
            </div>
          </Empty>
        ) : (
          <Empty title="No upcoming events yet">
            <p>Host the first one. It takes about two minutes.</p>
            <a className="button primary" href={href.create}>
              Create an event
            </a>
          </Empty>
        ))}
      {shown && shown.length > 0 && asMap && (
        <>
          {mapped.length > 0 && <EventsMap summaries={mapped} now={now} />}
          {mapped.length < shown.length && (
            <p className="quiet">
              {plural(shown.length - mapped.length, "event is", "events are")} not on the map: online,
              or the organizer didn’t place a pin.{" "}
              <button type="button" className="text" onClick={() => setAsMap(false)}>
                Show as a list
              </button>
            </p>
          )}
        </>
      )}
      {shown && shown.length > 0 && !asMap && !split && cards(shown)}
      {shown && shown.length > 0 && split && (
        <>
          <h3>Near you</h3>
          {near.length > 0 ? (
            cards(near)
          ) : (
            <p className="quiet">Nothing near you yet. Here’s what’s on everywhere else.</p>
          )}
          {others.length > 0 && (
            <>
              <h3>Online and everywhere else</h3>
              {cards(others)}
            </>
          )}
        </>
      )}
    </section>
  );
}

function PlaceSelect({
  summaries,
  value,
  onChange,
  isLocated,
}: {
  summaries: EventSummary[];
  value: string;
  onChange: (value: string) => void;
  isLocated: boolean;
}) {
  const { online, countries } = placeOptions(summaries);
  return (
    <label className="place-select">
      <span className="hidden">Where</span>
      <select value={value} onChange={({ target }) => onChange(target.value)}>
        <option value="">Anywhere</option>
        {(online || value === "online") && <option value="online">Online only</option>}
        {isLocated && (
          <optgroup label="Near you">
            {[10, 50, 200].map((km) => (
              <option key={km} value={`near:${km}`}>
                Within {km} km
              </option>
            ))}
          </optgroup>
        )}
        {countries.map(({ name, all, cities }) => (
          <optgroup key={all} label={name}>
            <option value={all}>All of {name}</option>
            {cities.map(([id, city]) => (
              <option key={id} value={id}>
                {city}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** Offers to list what is close first. Nothing is hidden from those who don't. */
function NearMe({ state, onForget }: { state: ReturnType<typeof useHere>["state"]; onForget: () => void }) {
  if (state === "known") {
    return (
      <p className="near-me quiet">
        <Icon name="pin" size={18} /> <span>Events near you come first.</span>
        <button type="button" className="text" onClick={onForget}>
          Stop using my location
        </button>
      </p>
    );
  }
  if (state === "refused") {
    return (
      <p className="near-me quiet" role="status">
        Your browser isn’t sharing where you are, so here’s everything by date.
        <button type="button" className="text" onClick={findMe}>
          Try again
        </button>
      </p>
    );
  }
  return (
    <div className="near-me">
      <button type="button" onClick={findMe} disabled={state === "asking"}>
        <Icon name="pin" /> {state === "asking" ? "Finding you…" : "Show events near me first"}
      </button>
      <span className="quiet">Your location stays on this device.</span>
    </div>
  );
}
