import type { EventDetails, Revenue, Seat, SeatLockEvent } from "seatlock-off-chain";

import type { Chain } from "./chain";
import type { Wallet } from "./wallet";

// What the pages load.

/** An event as a list shows it. */
export type EventSummary = { event: SeatLockEvent; details: EventDetails; taken: number };

export async function loadSummaries(chain: Chain): Promise<EventSummary[]> {
  const seatlock = chain.seatlockFor();
  const [events, seats] = await Promise.all([seatlock.listEvents(), seatlock.listAllSeats()]);
  const details = await chain.readDetails(events);
  return events.map((event) => ({
    event,
    details: details.get(event.eventId) ?? {},
    taken: seats.filter(
      (seat) => seat.eventId === event.eventId && chain.sdk.isWellFormed(seat, event.record),
    ).length,
  }));
}

export type EventView = {
  event: SeatLockEvent;
  details: EventDetails;
  /** Seats not checked in, refunded or collected yet. */
  seats: Seat[];
  /** The seats that hold the right amount. */
  valid: Seat[];
  revenue: Revenue[];
};

export async function loadEvent(chain: Chain, eventId: string): Promise<EventView | null> {
  const seatlock = chain.seatlockFor();
  const event = await seatlock.getEvent(eventId);
  if (event === null) return null;
  const [seats, revenue, details] = await Promise.all([
    seatlock.listSeats(event),
    seatlock.listRevenue(event),
    chain.readDetails([event]),
  ]);
  return {
    event,
    details: details.get(eventId) ?? {},
    seats,
    valid: seats.filter((seat) => chain.sdk.isWellFormed(seat, event.record)),
    revenue,
  };
}

export type Mine = {
  summaries: EventSummary[];
  seats: { seat: Seat; event: SeatLockEvent; details: EventDetails; isValid: boolean }[];
  badges: EventSummary[];
  payouts: Awaited<ReturnType<import("seatlock-off-chain").SeatLock["listPayouts"]>>;
};

export async function loadMine(chain: Chain, wallet: Wallet): Promise<Mine> {
  const seatlock = chain.seatlockFor(wallet.api);
  const [summaries, seats, payouts] = await Promise.all([
    loadSummaries(chain),
    seatlock.listSeatsOf(wallet.address),
    seatlock.listPayouts(),
  ]);
  const byId = new Map(summaries.map((summary) => [summary.event.eventId, summary]));
  const badges = await seatlock.listBadges(
    wallet.address,
    summaries.map(({ event }) => event),
  );
  return {
    summaries,
    payouts,
    badges: badges.map(({ eventId }) => byId.get(eventId)!),
    seats: seats.flatMap((seat) => {
      const found = byId.get(seat.eventId);
      if (!found) return [];
      const { event, details } = found;
      return [{ seat, event, details, isValid: chain.sdk.isWellFormed(seat, event.record) }];
    }),
  };
}
