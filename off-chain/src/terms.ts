import type { EventTerms } from "./types.js";

const HOUR = 3_600_000;

/** What an organizer gets unless they choose otherwise. */
export const DEFAULT_TERMS = {
  ticketPrice: 0n,
  capacity: 60,
  forfeitFeeBps: 1000, // 10%
  revenueFeeBps: 200, // 2%
  settleDelay: 24 * HOUR,
  vestingDuration: 7 * 24 * HOUR,
};

/** The least a deposit or a ticket price can be: 2 ADA. */
export const MIN_LOVELACE = 2_000_000n;

/** The most guests an event can take, so that confirming it fits in one transaction. */
export const MAX_CAPACITY = 60;

/** How long before the event a guest must give up their seat, if they do. */
export const UNREGISTER_NOTICE_MS = 24 * 60 * 60_000;

/** The last moment a guest can give up their seat (before it, not at it). */
export const unregisterEnd = (terms: { eventStart: number }) => terms.eventStart - UNREGISTER_NOTICE_MS;

/** The share of registered guests who must check in for an event to confirm itself. */
export const ATTENDANCE_BPS = 6_000;

/**
 * How long guests can report a problem after check-in closes, and how long the
 * admin then has to decide, in milliseconds. Fixed when SeatLock is deployed.
 */
export type Periods = { reviewMs: number; decisionMs: number };

/** The periods on public networks: 24 hours, then 7 days. */
export const PUBLIC_PERIODS: Periods = { reviewMs: 24 * HOUR, decisionMs: 7 * 24 * HOUR };

/** The last moment guests can report a problem. */
export function reviewEnd(
  terms: Pick<EventTerms, "claimDeadline">,
  periods: Periods = PUBLIC_PERIODS,
): number {
  return terms.claimDeadline + periods.reviewMs;
}

/**
 * The last moment an event can be confirmed. After it, an event that is still
 * not confirmed refunds everyone.
 */
export function decisionEnd(
  terms: Pick<EventTerms, "claimDeadline">,
  periods: Periods = PUBLIC_PERIODS,
): number {
  return reviewEnd(terms, periods) + periods.decisionMs;
}

/** How many of `registered` guests must check in for the event to confirm itself. */
export function attendanceNeeded(registered: number): number {
  return Math.ceil((registered * ATTENDANCE_BPS) / 10_000);
}

const isHex = (value: string, bytes: number) =>
  new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(value);
/** The longest name, in bytes of UTF-8. */
export const MAX_NAME_BYTES = 64;

/** Text an attendee can read: not blank, padded, or hiding control characters. */
function isName(name: string): boolean {
  const { length } = new TextEncoder().encode(name);
  const isHidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
  return length > 0 && length <= MAX_NAME_BYTES && name.trim() === name && !isHidden.test(name);
}

const isBps = (value: number) => Number.isInteger(value) && value >= 0 && value <= 10_000;

/**
 * What is wrong with an event's terms, in words an organizer can act on. Empty
 * if nothing. Mirrors `event_record.is_well_formed` on chain.
 */
export function termsProblems(terms: EventTerms): string[] {
  const times = [terms.eventStart, terms.eventEnd, terms.claimDeadline];
  const checks: [boolean, string][] = [
    [
      isName(terms.name),
      `The name must be 1 to ${MAX_NAME_BYTES} bytes of plain text, with no spaces around it.`,
    ],
    [isHex(terms.organizer, 28), "The organizer must be a 28-byte key hash."],
    [isHex(terms.beneficiary.hash, 28), "The beneficiary must be a 28-byte hash."],
    [isHex(terms.scannerKey, 32), "The scanner key must be a 32-byte public key."],
    terms.ticketPrice === 0n
      ? [terms.deposit >= MIN_LOVELACE, "The deposit must be at least 2 ADA."]
      : [
          terms.deposit === 0n && terms.ticketPrice >= MIN_LOVELACE,
          "A paid event takes no deposit, and its ticket price must be at least 2 ADA.",
        ],
    [
      Number.isInteger(terms.capacity) && terms.capacity >= 1 && terms.capacity <= MAX_CAPACITY,
      `An event can take 1 to ${MAX_CAPACITY} guests.`,
    ],
    [times.every(Number.isSafeInteger), "The event's times are not valid."],
    [terms.eventStart < terms.eventEnd, "The event must end after it starts."],
    [terms.eventStart < terms.claimDeadline, "Check-in must close after the event starts."],
    [isBps(terms.forfeitFeeBps) && isBps(terms.revenueFeeBps), "Fees must be from 0% to 100%."],
    [
      Number.isSafeInteger(terms.settleDelay) && terms.settleDelay >= 0,
      "The settlement delay cannot be negative.",
    ],
    [
      Number.isSafeInteger(terms.vestingDuration) && terms.vestingDuration > 0,
      "The vesting duration must be positive.",
    ],
  ];
  return checks.filter(([ok]) => !ok).map(([, problem]) => problem);
}

/** A share of an amount, in basis points, rounded down as the validators do. */
export function share(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps)) / 10_000n;
}
