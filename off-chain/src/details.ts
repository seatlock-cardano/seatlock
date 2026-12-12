import { KoiosProvider } from "@meshsdk/core";

import type { ChainProvider } from "./types.js";

// What an organizer tells people about an event, beyond its on-chain record. It
// travels as metadata of the transaction that made the event's current UTxO.
// The organizer signs that transaction, so nobody else can change it. No
// validator reads it: it is information, not a term the contract enforces.

/** The metadata label: "SEATLOCK" on a phone's keypad. */
export const DETAILS_LABEL = 73285625;

/** A point on a map, to 5 decimal places: about a meter. */
export type EventLocation = {
  lat: number;
  lon: number;
  /** Only the neighborhood is given. */
  approximate?: boolean;
};

export type EventDetails = {
  description?: string;
  /** Who is hosting, as they call themselves. Nothing proves it. */
  host?: string;
  /** The venue and its address, or how to join online. */
  place?: string;
  /** Held online. */
  online?: boolean;
  /** For finding events by place. */
  city?: string;
  country?: string;
  /** Where it is on a map. */
  location?: EventLocation;
  /** A web page, starting with https:// or http://. */
  link?: string;
  /** A picture of the event: a link to an image, starting with https:// or http://. */
  image?: string;
  /** The attendance badges show `image` instead of SeatLock's. */
  badgeImage?: boolean;
  /** Picks the cover's color. */
  cover?: number;
  /** Seats the app offered, before the record held a limit. Use the record's `capacity`. */
  capacity?: number;
  /** Left out of the app's public list. Still public on the chain. */
  unlisted?: boolean;
};

/** The longest each text can be, in bytes of UTF-8. */
export const DETAILS_LIMITS = {
  description: 1500,
  host: 64,
  place: 200,
  city: 64,
  country: 64,
  link: 300,
  image: 300,
};

type TextField = keyof typeof DETAILS_LIMITS;
const TEXT_FIELDS = Object.keys(DETAILS_LIMITS) as TextField[];

type MetadataValue = number | string | MetadataValue[] | { [key: string]: MetadataValue };

const bytesIn = (text: string) => new TextEncoder().encode(text).length;

/** Metadata strings hold at most 64 bytes, so cut a text into pieces. */
function pieces(text: string): string[] {
  const result: string[] = [];
  let piece = "";
  for (const character of text) {
    if (bytesIn(piece + character) > 64) {
      result.push(piece);
      piece = "";
    }
    piece += character;
  }
  return piece ? [...result, piece] : result;
}

/** What is wrong with the details, in words an organizer can act on. */
export function detailsProblems(details: EventDetails): string[] {
  const problems: string[] = [];
  for (const field of TEXT_FIELDS) {
    if (bytesIn(details[field] ?? "") > DETAILS_LIMITS[field]) {
      problems.push(`The ${field} is too long.`);
    }
  }
  if (details.link && cleanLink(details.link) === undefined) {
    problems.push("The link must start with https:// or http://.");
  }
  if (details.image && cleanLink(details.image) === undefined) {
    problems.push("The image link must start with https:// or http://.");
  }
  const { capacity } = details;
  if (capacity !== undefined && !(Number.isSafeInteger(capacity) && capacity > 0)) {
    problems.push("The guest limit must be a whole number above 0.");
  }
  if (details.location && !isPoint(details.location)) {
    problems.push("That is not a place on the map.");
  }
  return problems;
}

function isPoint({ lat, lon }: { lat: number; lon: number }): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

/** Metadata holds whole numbers only. */
const POINT_SCALE = 100_000;

/** Details as a transaction's metadata, or null if there are none. */
export function detailsToMetadata(eventId: string, details: EventDetails): MetadataValue | null {
  const value: { [key: string]: MetadataValue } = {};
  for (const field of TEXT_FIELDS) {
    const text = details[field]?.trim();
    if (text) value[field] = pieces(text);
  }
  if (details.cover) value.cover = details.cover;
  if (details.capacity) value.capacity = details.capacity;
  if (details.unlisted) value.unlisted = 1;
  if (details.badgeImage && details.image) value.badge_image = 1;
  if (details.online) value.online = 1;
  if (details.location) {
    const { lat, lon, approximate } = details.location;
    value.at = [lat, lon].map((n) => Math.round(n * POINT_SCALE));
    if (approximate) value.area = 1;
  }
  return Object.keys(value).length > 0 ? { [eventId]: value } : null;
}

function cleanLink(link: string): string | undefined {
  try {
    const url = new URL(link);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Read details anyone may have written: keep only what fits. */
export function detailsFromMetadata(eventId: string, metadata: unknown): EventDetails {
  const all = metadata as Record<string, unknown> | null | undefined;
  const value = (typeof all === "object" ? all?.[eventId] : undefined) as
    | Record<string, unknown>
    | null
    | undefined;
  if (typeof value !== "object" || value === null) return {};
  const details: EventDetails = {};
  for (const field of TEXT_FIELDS) {
    const raw = value[field];
    const parts = Array.isArray(raw) ? raw : [raw];
    if (!parts.every((part) => typeof part === "string")) continue;
    const text = parts
      .join("")
      // Hidden characters, except line breaks, can make text read as another.
      .replace(/(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, "")
      .trim();
    if (text && bytesIn(text) <= DETAILS_LIMITS[field]) details[field] = text;
  }
  for (const field of ["link", "image"] as const) {
    if (details[field] !== undefined) details[field] = cleanLink(details[field]);
    if (details[field] === undefined) delete details[field];
  }
  const number = (field: string) => {
    const n = Number(value[field]);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  };
  const cover = number("cover");
  const capacity = number("capacity");
  if (cover !== undefined) details.cover = cover;
  if (capacity !== undefined) details.capacity = capacity;
  if (number("unlisted") === 1) details.unlisted = true;
  if (number("badge_image") === 1 && details.image) details.badgeImage = true;
  if (number("online") === 1) details.online = true;
  const { at } = value;
  if (Array.isArray(at) && at.length === 2 && at.every((n) => n !== null && typeof n !== "object" && Number.isSafeInteger(Number(n)))) {
    const [lat, lon] = at.map((n) => Number(n) / POINT_SCALE) as [number, number];
    if (isPoint({ lat, lon })) {
      details.location = number("area") === 1 ? { lat, lon, approximate: true } : { lat, lon };
    }
  }
  return details;
}

// ------------------------------------------------------- A guest who leaves

/** The longest reason a guest can give for leaving, in bytes of UTF-8. */
export const REASON_LIMIT = 200;

/** Text as it reads: hidden characters removed, and trimmed. */
const plain = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim();

/** What is wrong with a reason for leaving, or null. */
export function reasonProblem(reason: string): string | null {
  const text = plain(reason);
  if (!text) return "Say why you are giving up your seat.";
  if (bytesIn(text) > REASON_LIMIT) return "That reason is too long.";
  return null;
}

/**
 * A guest's reason for giving up their seat, as the metadata of the
 * transaction that removes them. It is public for good. No validator reads it.
 */
export function leaveToMetadata(eventId: string, reason: string): MetadataValue {
  return { [eventId]: { leave: pieces(plain(reason)) } };
}

/** The reason in a transaction's metadata, if it is one for this event. */
export function leaveFromMetadata(eventId: string, metadata: unknown): string | undefined {
  const all = metadata as Record<string, unknown> | null | undefined;
  const value = (typeof all === "object" ? all?.[eventId] : undefined) as
    | Record<string, unknown>
    | null
    | undefined;
  const raw = typeof value === "object" && value !== null ? value.leave : undefined;
  const parts = Array.isArray(raw) ? raw : [raw];
  if (!parts.every((part) => typeof part === "string")) return undefined;
  const text = plain(parts.join(""));
  return text && bytesIn(text) <= REASON_LIMIT ? text : undefined;
}

const isNotFound = (error: unknown) =>
  /\b404\b|not.?found/i.test(
    error instanceof Error ? error.message : (JSON.stringify(error) ?? String(error)),
  );

/** Our metadata on each transaction, by transaction. Throws if it cannot be read. */
export async function fetchMetadata(
  provider: ChainProvider,
  txHashes: readonly string[],
): Promise<Map<string, unknown>> {
  const hashes = [...new Set(txHashes)];
  const found = new Map<string, unknown>(hashes.map((hash) => [hash, undefined]));
  if (hashes.length === 0) return found;
  if (provider instanceof KoiosProvider) {
    for (let i = 0; i < hashes.length; i += 50) {
      const rows = await provider.post("tx_metadata", { _tx_hashes: hashes.slice(i, i + 50) });
      if (!Array.isArray(rows)) throw new Error("Koios returned no metadata");
      for (const row of rows) found.set(row.tx_hash, row.metadata?.[DETAILS_LABEL]);
    }
    return found;
  }
  // Blockfrost, and the devnet's indexer, which speaks its language.
  const queue = hashes.slice();
  const work = async () => {
    for (let hash = queue.pop(); hash !== undefined; hash = queue.pop()) {
      try {
        const rows = await provider.get(`txs/${hash}/metadata`);
        const row = Array.isArray(rows)
          ? rows.find((r) => String(r.label) === String(DETAILS_LABEL))
          : undefined;
        found.set(hash, row?.json_metadata);
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, work));
  return found;
}
