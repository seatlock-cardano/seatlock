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
      return "Check-in closed";
  }
}
