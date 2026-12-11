import { scannerPublicKey, type SeatLockEvent } from "seatlock-off-chain";

import { storage } from "./storage";

// The door key: the secret that approves check-ins. The event's record holds
// its public half. A device keeps every key it was given: a replacement may
// never reach the chain, and then the one before it is still the right one.

/** More than anyone needs, and few enough to look through. */
const MOST = 50;

const matches = (secret: string | null, publicKey: string): secret is string => {
  try {
    return secret !== null && scannerPublicKey(secret) === publicKey;
  } catch {
    return false;
  }
};

const saved = (eventId: string): string[] =>
  ["door", "door-next"].flatMap((name) => storage.get(`${name}:${eventId}`)?.split(",") ?? []);

export const doorKeys = {
  add(eventId: string, key: string): void {
    const keys = [...new Set([key, ...saved(eventId)])].slice(0, MOST);
    storage.set(`door:${eventId}`, keys.join());
  },
  /** This device's key for an event, if it has the one the event has now. */
  for: ({ eventId, record }: SeatLockEvent): string | null =>
    saved(eventId).find((key) => matches(key, record.scannerKey)) ?? null,
};
