import type { EventRecord } from "seatlock-off-chain";

import { clock, day, duration } from "./format";

export type Phase = "open" | "checkin" | "closed" | "cancelled";

export function phaseOf(record: EventRecord, now: number): Phase {
  if (record.status === "cancelled") return "cancelled";
  if (now < record.eventStart) return "open";
  return now < record.claimDeadline ? "checkin" : "closed";
}

export function phaseLabel(record: EventRecord, now: number): string {
  switch (phaseOf(record, now)) {
    case "cancelled":
      return "Cancelled";
    case "open":
      return `Starts in ${duration(record.eventStart - now)}`;
    case "checkin":
      return day(now) === day(record.claimDeadline)
        ? `Check-in open until ${clock(record.claimDeadline)}`
        : `Check-in open until ${day(record.claimDeadline)}`;
    case "closed":
      return record.status === "confirmed" ? "Took place" : "Check-in closed";
  }
}

// What happens to the money after check-in closes. The periods are fixed when
// SeatLock is deployed; the chain connection sets them (24 hours and 7 days on
// public networks).

const HOUR = 3_600_000;
let periods = { reviewMs: 24 * HOUR, decisionMs: 7 * 24 * HOUR };

export function setPeriods(next: { reviewMs: number; decisionMs: number }): void {
  periods = next;
}

/** The last moment guests can report a problem. */
export const reviewEnd = (record: EventRecord) => record.claimDeadline + periods.reviewMs;

/** The last moment the event can be confirmed; then everyone can be refunded. */
export const decisionEnd = (record: EventRecord) => reviewEnd(record) + periods.decisionMs;

/**
 * - `held`: before check-in closes, the money waits.
 * - `review`: guests can still report a problem.
 * - `deciding`: it can be confirmed, by anyone if the rules are met, else by the admin.
 * - `confirmed`: the organizer can be paid.
 * - `refunding`: cancelled, or never confirmed in time: everyone can take their money back.
 */
export type Money = "held" | "review" | "deciding" | "confirmed" | "refunding";

export function moneyOf(record: EventRecord, now: number): Money {
  if (record.status === "confirmed") return "confirmed";
  if (record.status === "cancelled") return "refunding";
  if (now < record.claimDeadline) return "held";
  if (now <= reviewEnd(record)) return "review";
  return now <= decisionEnd(record) ? "deciding" : "refunding";
}

/** How many of `registered` guests must check in for the event to confirm itself: 60%. */
export const attendanceNeeded = (registered: number) => Math.ceil((registered * 6) / 10);
