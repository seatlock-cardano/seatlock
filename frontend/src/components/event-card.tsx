import type { EventRecord } from "seatlock-off-chain";

import type { EventSummary } from "../lib/data";
import { away } from "../lib/geo";
import { useState } from "react";

import { ada, clock, plural, soon } from "../lib/format";
import { phaseLabel, phaseOf } from "../lib/phase";
import { href } from "../lib/routes";
import { placeOf } from "../lib/where";
import { Icon } from "./ui";

/** How many colors `details.cover` can pick from. */
export const COVERS = ["Cobalt", "Ink", "Plum", "Forest", "Teal", "Rust"];

/**
 * The event's picture, if its organizer gave one that loads. Otherwise seats
 * in rows, one of them taken: the same for the same event every time.
 */
export function Cover({ seed, color = 0, image }: { seed: string; color?: number; image?: string }) {
  const [broken, setBroken] = useState<string>();
  if (image && broken !== image) {
    return (
      <img
        className="cover"
        src={image}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(image)}
      />
    );
  }
  return <Seats seed={seed} color={color} />;
}

function Seats({ seed, color }: { seed: string; color: number }) {
  const at = (n: number) => seed.charCodeAt(n % seed.length) * (n + 7);
  const columns = 18;
  const rows = 6;
  const mine = (at(3) % 2) + 2 + rows * ((at(5) % (columns - 6)) + 3);
  return (
    <svg
      className={`cover cover-${color % COVERS.length}`}
      viewBox={`0 0 ${columns * 30} ${rows * 30}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      {Array.from({ length: columns * rows }, (_, n) => (
        <rect
          key={n}
          x={Math.floor(n / rows) * 30 + 5}
          y={(n % rows) * 30 + 5}
          width="20"
          height="20"
          rx="6"
          className={n === mine ? "mine" : undefined}
          opacity={n === mine ? 1 : 0.07 + ((at(n) * 13) % 10) / 55}
        />
      ))}
    </svg>
  );
}

/** "Free", or the ticket's price. */
export function priceLabel(record: EventRecord): string {
  return record.ticketPrice > 0n ? `${ada(record.ticketPrice)} ticket` : "Free";
}

/** Seats still free: the limit is on chain, with the list of guests. */
export const seatsLeft = (record: EventRecord): number =>
  Math.max(0, record.capacity - record.guests.length);

export function EventCard({
  summary: { event, details, taken },
  now,
  km = null,
  to = href.event(event.eventId),
}: {
  summary: EventSummary;
  now: number;
  /** How far away it is. */
  km?: number | null;
  to?: string;
}) {
  const { record, eventId } = event;
  const phase = phaseOf(record, now);
  const place = placeOf(details);
  const left = seatsLeft(record);
  const isOver = phase === "closed" || phase === "cancelled";
  return (
    <a className={`card event-card ${isOver ? "over" : ""}`} href={to}>
      <div className="card-cover">
        <Cover seed={eventId} color={details.cover} image={details.image} />
        {phase !== "open" && <span className={`pill ${phase}`}>{phaseLabel(record, now)}</span>}
      </div>
      <div className="card-body">
        <p className="when">
          {soon(record.eventStart, now)}, {clock(record.eventStart)}
        </p>
        <h3>{record.name}</h3>
        {place && (
          <p className="meta">
            <Icon name={details.online ? "online" : "pin"} size={18} /> <span>{place}</span>
          </p>
        )}
        {km !== null && <p className="quiet">{away(km)}</p>}
        <p className="card-foot">
          <span>
            <strong>{priceLabel(record)}</strong>
            {record.deposit > 0n && <span className="quiet">{ada(record.deposit)} deposit</span>}
          </span>
          {phase === "open" && (
            <span className="quiet">
              {left === 0
                ? "Full"
                : left <= 10
                  ? `${plural(left, "seat")} left`
                  : taken > 0
                    ? `${taken.toLocaleString()} reserved`
                    : ""}
            </span>
          )}
        </p>
      </div>
    </a>
  );
}
