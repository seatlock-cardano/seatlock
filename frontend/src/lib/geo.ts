import { useEffect, useSyncExternalStore } from "react";

// Places: finding them, and how far away they are. OpenStreetMap's free
// service finds them, and asks for at most one request a second, none of them
// while someone is still typing.

export type Point = { lat: number; lon: number };

/** A place found by its name. */
export type Place = Point & { name: string; city?: string; country?: string };

export const round = (n: number, decimals: number) => Number(n.toFixed(decimals));

/** A point moved by up to about 800 meters, to show a neighborhood only. */
export const blur = ({ lat, lon }: Point): Point => ({ lat: round(lat, 2), lon: round(lon, 2) });

/** The distance between two points, in kilometers. */
export function distance(a: Point, b: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "Less than 1 km away", "12 km away" */
export const away = (km: number) =>
  km < 1 ? "Less than 1 km away" : `${Math.round(km).toLocaleString()} km away`;

export const directionsUrl = ({ lat, lon }: Point) =>
  `https://www.openstreetmap.org/directions?to=${lat}%2C${lon}`;

// ------------------------------------------------------------------ Searching

type NominatimPlace = {
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  address?: Record<string, string>;
};

const answers = new Map<string, unknown>();
let queue: Promise<unknown> = Promise.resolve();

function ask<T>(path: string): Promise<T> {
  if (answers.has(path)) return Promise.resolve(answers.get(path) as T);
  const answer = queue.then(async () => {
    const response = await fetch(`https://nominatim.openstreetmap.org/${path}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`The map service answered ${response.status}`);
    const data = (await response.json()) as T;
    answers.set(path, data);
    return data;
  });
  // The next request starts at least a second after this one ends.
  queue = answer.catch(() => {}).then(() => new Promise((next) => setTimeout(next, 1100)));
  return answer;
}

export function readPlace(found: NominatimPlace): Place {
  const address = found.address ?? {};
  const city =
    address.city ?? address.town ?? address.village ?? address.municipality ?? address.county ?? address.state;
  // The whole address, less what nobody writes on an invitation.
  const parts = (found.display_name ?? found.name ?? "")
    .split(", ")
    .filter((part) => part !== address.postcode && part !== address.country)
    .slice(0, 4);
  if (city && parts.length > 0 && !parts.includes(city)) parts.push(city);
  const name = parts.join(", ");
  return {
    lat: round(Number(found.lat), 5),
    lon: round(Number(found.lon), 5),
    name,
    city,
    country: address.country,
  };
}

const OPTIONS = "format=jsonv2&addressdetails=1&accept-language=en";

export async function findPlaces(text: string): Promise<Place[]> {
  const query = encodeURIComponent(text.trim());
  const found = await ask<NominatimPlace[]>(`search?${OPTIONS}&limit=5&q=${query}`);
  return found.map(readPlace);
}

/** What is at a point. */
export async function placeAt({ lat, lon }: Point): Promise<Place> {
  const found = await ask<NominatimPlace & { error?: string }>(
    `reverse?${OPTIONS}&lat=${round(lat, 5)}&lon=${round(lon, 5)}`,
  );
  // The sea has no address.
  return found.error ? { lat, lon, name: "" } : { ...readPlace(found), lat, lon };
}

// --------------------------------------------------------- Where the visitor is

/** The visitor's place. It stays in this page: it is never stored or sent. */
type Here = { state: "unknown" | "asking" | "refused"; point?: undefined } | { state: "known"; point: Point };

let here: Here = { state: "unknown" };
const listeners = new Set<() => void>();
function setHere(next: Here) {
  here = next;
  for (const listener of listeners) listener();
}

/** Where the device is. The browser asks the visitor first. */
export function locate(): Promise<Point> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("no location"));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude }),
      reject,
      { maximumAge: 600_000, timeout: 20_000 },
    );
  });
}

export function findMe(): void {
  if (here.state === "asking") return;
  setHere({ state: "asking" });
  locate().then(
    (point) => setHere({ state: "known", point }),
    () => setHere({ state: "refused" }),
  );
}

export function forgetMe(): void {
  setHere({ state: "unknown" });
}

let checked = false;

/** The visitor's place, found at once if they allowed it before. */
export function useHere(): Here {
  useEffect(() => {
    if (checked) return;
    checked = true;
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then(({ state }) => state === "granted" && findMe())
      .catch(() => {});
  }, []);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => here,
  );
}
