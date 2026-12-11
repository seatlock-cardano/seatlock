import { scannerPublicKey, type SeatLockEvent } from "seatlock-off-chain";

import { storage } from "./storage";

// The door key: the secret that approves check-ins. The event's record holds
// its public half. A replacement waits beside the old key until the record
// changes, so neither is lost if sending it fails or the page closes.

const matches = (secret: string | null, publicKey: string): secret is string => {
  try {
    return secret !== null && scannerPublicKey(secret) === publicKey;
  } catch {
    return false;
  }
};

export const doorKeys = {
  set: (eventId: string, key: string) => storage.set(`door:${eventId}`, key),
  setNext: (eventId: string, key: string) => storage.set(`door-next:${eventId}`, key),
  /** This device's key for an event, if it is the one the event has now. */
  for({ eventId, record }: SeatLockEvent): string | null {
    const next = storage.get(`door-next:${eventId}`);
    if (matches(next, record.scannerKey)) return next;
    const key = storage.get(`door:${eventId}`);
    return matches(key, record.scannerKey) ? key : null;
  },
};
