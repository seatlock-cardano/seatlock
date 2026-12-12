import type { EventDetails } from "seatlock-off-chain";

import type { EventSummary } from "./data";
import { blur, distance, type Place, type Point } from "./geo";
import { text } from "./input";

// Where an event is: as an organizer fills it in, and as guests look for it.

/** The longest a place can be, in bytes: `DETAILS_LIMITS` in the off-chain package. */
const PLACE_LIMIT = 200;
const CITY_LIMIT = 64;

/** The "Where" part of a form. */
export type Where = {
  kind: "venue" | "online";
  /** The venue. */
  place: string;
  /** How to join online. Kept apart, so switching kinds loses nothing. */
  join: string;
  /** What the map put in `place`: still there unless they changed it. */
  filled: string;
  city: string;
  country: string;
  pin: Point | null;
  /** Publish the neighborhood only. */
  area: boolean;
};

export const NOWHERE: Where = {
  kind: "venue",
  place: "",
  join: "",
  filled: "",
  city: "",
  country: "",
  pin: null,
  area: false,
};

export function whereOf(details: EventDetails): Where {
  const { location } = details;
  return {
    ...NOWHERE,
    kind: details.online ? "online" : "venue",
    place: details.online ? "" : (details.place ?? ""),
    join: details.online ? (details.place ?? "") : "",
    city: details.city ?? "",
    country: details.country ?? "",
    pin: location ? { lat: location.lat, lon: location.lon } : null,
    area: location?.approximate ?? false,
  };
}

/** A saved "Where", or a fresh one if it cannot be used. */
export function savedWhere(saved: unknown): Where {
  if (typeof saved !== "object" || saved === null) return NOWHERE;
  const from = saved as Record<string, unknown>;
  const pin = from.pin as Point | null | undefined;
  const isPoint = Number.isFinite(pin?.lat) && Number.isFinite(pin?.lon);
  const string = (key: string) => (typeof from[key] === "string" ? (from[key] as string) : "");
  return {
    kind: from.kind === "online" ? "online" : "venue",
    place: string("place"),
    join: string("join"),
    filled: string("filled"),
    city: string("city"),
    country: string("country"),
    pin: isPoint ? { lat: pin!.lat, lon: pin!.lon } : null,
    area: from.area === true,
  };
}

const cut = (value: string | undefined, limit: number) => text(limit)(value ?? "", "").trim();

/** Put the pin at a place, and write down where that is. */
export function pinAt(where: Where, { lat, lon, name, city, country }: Place): Where {
  const next = {
    ...where,
    pin: { lat, lon },
    city: cut(city, CITY_LIMIT),
    country: cut(country, CITY_LIMIT),
  };
  const filled = cut(where.area ? townOf(next) : name, PLACE_LIMIT);
  // What the organizer wrote stays.
  const isTheirs = where.place.trim() !== "" && where.place !== where.filled;
  return isTheirs || !filled ? next : { ...next, place: filled, filled };
}

/** Show only the neighborhood, or the exact place again. */
export function showArea(where: Where, area: boolean): Where {
  const next = { ...where, area };
  // Only the area was published, so nobody knows the exact place any more.
  const { pin } = where;
  const isRough = pin !== null && pin.lat === blur(pin).lat && pin.lon === blur(pin).lon;
  if (!area && isRough) return { ...next, pin: null, city: "", country: "" };
  // An address the map filled in would give the place away.
  if (!area || where.place !== where.filled || where.place === "") return next;
  const filled = cut(townOf(where), PLACE_LIMIT);
  return { ...next, place: filled, filled };
}

/** The part of an event's details that says where it is. */
export function whereDetails(where: Where): Partial<EventDetails> {
  const venue = where.kind === "venue";
  const place = (venue ? where.place : where.join).trim() || undefined;
  const { pin, area } = where;
  return {
    place,
    online: venue ? undefined : true,
    city: (venue && where.city) || undefined,
    country: (venue && where.country) || undefined,
    location: !venue || !pin ? undefined : area ? { ...blur(pin), approximate: true } : pin,
  };
}

export function whereProblem(where: Where): string | undefined {
  if (where.kind === "venue" && !where.place.trim() && !where.pin) {
    return "Say where it is. If you don’t know yet, write “To be announced”.";
  }
  return undefined;
}

/** "Kampala, Uganda" */
export const townOf = ({ city, country }: { city?: string; country?: string }) =>
  [city, country].filter(Boolean).join(", ");

/** Where an event is, in a few words. Undefined if nobody said. */
export function placeOf(details: EventDetails): string | undefined {
  return details.online ? "Online" : (details.place ?? (townOf(details) || undefined));
}

// ------------------------------------------------------------------ Filtering

const ALL = "*";
const at = (country = "", city = ALL) => `at:${country.toLowerCase()}|${city.toLowerCase()}`;

/** The places events are in, for a list to pick from. */
export function placeOptions(summaries: EventSummary[]) {
  const countries = new Map<string, { name: string; cities: Map<string, string> }>();
  let online = false;
  for (const { details } of summaries) {
    if (details.online) online = true;
    else if (details.city || details.country) {
      const country = details.country?.trim() ?? "";
      const key = country.toLowerCase();
      const entry = countries.get(key) ?? { name: country, cities: new Map<string, string>() };
      countries.set(key, entry);
      if (details.city) entry.cities.set(at(country, details.city), details.city);
    }
  }
  return {
    online,
    countries: [...countries.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, cities }) => ({
        name: name || "Other places",
        all: at(name),
        cities: [...cities].sort(([, a], [, b]) => a.localeCompare(b)),
      })),
  };
}

/** How far an event is, in kilometers. Null if that can't be told. */
export function distanceTo({ location }: EventDetails, here?: Point): number | null {
  return location && here ? distance(here, location) : null;
}

/** Does an event fit a choice: "" for anywhere, "online", "near:50", or a place. */
export function isIn(details: EventDetails, choice: string, here?: Point): boolean {
  if (choice === "") return true;
  if (choice === "online") return details.online === true;
  if (choice.startsWith("near:")) {
    if (!here) return true;
    const km = distanceTo(details, here);
    return km !== null && km <= Number(choice.slice(5));
  }
  if (details.online || !(details.city || details.country)) return false;
  const country = details.country?.trim();
  return choice === at(country) || (details.city !== undefined && choice === at(country, details.city));
}

/** Close enough to go to. */
export const NEARBY = 100;

/** Events near the visitor, the nearest first, and all the others. */
export function nearFirst(summaries: EventSummary[], here: Point) {
  const km = (summary: EventSummary) => distanceTo(summary.details, here) ?? Infinity;
  return {
    near: summaries.filter((s) => km(s) <= NEARBY).sort((a, b) => km(a) - km(b)),
    others: summaries.filter((s) => !(km(s) <= NEARBY)),
  };
}
