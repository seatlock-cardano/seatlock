import type { EventTerms } from "./types.js";

const HOUR = 3_600_000;

/** What an organizer gets unless they choose otherwise. */
export const DEFAULT_TERMS = {
  ticketPrice: 0n,
  forfeitFeeBps: 1000, // 10%
  revenueFeeBps: 200, // 2%
  settleDelay: 24 * HOUR,
  vestingDuration: 7 * 24 * HOUR,
};

/** The least a deposit or a ticket price can be: 2 ADA. */
export const MIN_LOVELACE = 2_000_000n;

const isHex = (value: string, bytes: number) =>
  new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(value);
const isBps = (value: number) => Number.isInteger(value) && value >= 0 && value <= 10_000;

/**
 * What is wrong with an event's terms, in words an organizer can act on. Empty
 * if nothing. Mirrors `event_record.is_well_formed` on chain.
 */
export function termsProblems(terms: EventTerms): string[] {
  const times = [terms.eventStart, terms.eventEnd, terms.claimDeadline];
  const checks: [boolean, string][] = [
    [isHex(terms.organizer, 28), "The organizer must be a 28-byte key hash."],
    [isHex(terms.beneficiary.hash, 28), "The beneficiary must be a 28-byte hash."],
    [isHex(terms.scannerKey, 32), "The scanner key must be a 32-byte public key."],
    [terms.deposit >= MIN_LOVELACE, "The deposit must be at least 2 ADA."],
    [
      terms.ticketPrice === 0n || terms.ticketPrice >= MIN_LOVELACE,
      "The ticket price must be 0 or at least 2 ADA.",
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
