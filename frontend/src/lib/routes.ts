import type { Approval, OutRef } from "seatlock-off-chain";
import { useSyncExternalStore } from "react";

// Pages live in the URL's hash. A server never sees it, so a door key in a link
// stays private, and the app can be hosted as plain files.

export type Route =
  | { page: "home" }
  | { page: "create" }
  | { page: "tickets" }
  | { page: "hosting" }
  | { page: "how" }
  | { page: "manage"; eventId: string; isNew: boolean }
  | { page: "event"; eventId: string }
  | { page: "door"; eventId: string; seat?: OutRef; doorKey?: string }
  | { page: "claim"; eventId: string; seat?: OutRef; approval: Approval }
  /** The door's screen, which guests scan to check themselves in. */
  | { page: "screen"; eventId: string }
  | { page: "admin" }
  | { page: "missing" };

const EVENT = "([0-9a-f]{56})";
const SEAT = "([0-9a-f]{64})\\.(\\d{1,5})";
const match = (pattern: string, path: string) => new RegExp(`^${pattern}$`).exec(path);

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#?\/?/, "").replace(/\/$/, "");
  if (path === "") return { page: "home" };
  if (path === "create") return { page: "create" };
  if (path === "tickets") return { page: "tickets" };
  if (path === "hosting") return { page: "hosting" };
  if (path === "how") return { page: "how" };
  if (path === "admin") return { page: "admin" };
  let m = match(`event/${EVENT}`, path);
  if (m) return { page: "event", eventId: m[1]! };
  m = match(`manage/${EVENT}(/new)?`, path);
  if (m) return { page: "manage", eventId: m[1]!, isNew: m[2] !== undefined };
  m = match(`door/${EVENT}(?:/${SEAT}|/key/([0-9a-f]{64}))?`, path);
  if (m) {
    return {
      page: "door",
      eventId: m[1]!,
      seat: m[2] ? { txHash: m[2], outputIndex: Number(m[3]) } : undefined,
      doorKey: m[4],
    };
  }
  m = match(`screen/${EVENT}`, path);
  if (m) return { page: "screen", eventId: m[1]! };
  // The last part was a badge flag before every check-in gave a badge.
  m = match(`claim/${EVENT}/${SEAT}/([0-9a-f]{128})(?:/[01])?`, path);
  if (m) {
    return {
      page: "claim",
      eventId: m[1]!,
      seat: { txHash: m[2]!, outputIndex: Number(m[3]) },
      approval: { kind: "seat", signature: m[4]! },
    };
  }
  m = match(`in/${EVENT}/(\\d{1,15})/([0-9a-f]{128})`, path);
  if (m) {
    return {
      page: "claim",
      eventId: m[1]!,
      approval: { kind: "door", time: Number(m[2]), signature: m[3]! },
    };
  }
  return { page: "missing" };
}

const seatPath = (seat: OutRef) => `${seat.txHash}.${seat.outputIndex}`;

export const href = {
  home: "#/",
  create: "#/create",
  tickets: "#/tickets",
  hosting: "#/hosting",
  how: "#/how",
  manage: (eventId: string) => `#/manage/${eventId}`,
  /** The manage page, celebrating an event just created. */
  created: (eventId: string) => `#/manage/${eventId}/new`,
  event: (eventId: string) => `#/event/${eventId}`,
  door: (eventId: string) => `#/door/${eventId}`,
  /** What a ticket's QR code opens: this seat, at the door. */
  ticket: (eventId: string, seat: OutRef) => `#/door/${eventId}/${seatPath(seat)}`,
  /** Sets up a door device. Holds the secret key: share only with door staff. */
  doorKey: (eventId: string, key: string) => `#/door/${eventId}/key/${key}`,
  /** Where a guest checks in: with their scanned ticket's approval, or the door's code. */
  claim: (eventId: string, seat: OutRef, approval: Approval) =>
    approval.kind === "door"
      ? `#/in/${eventId}/${approval.time}/${approval.signature}`
      : `#/claim/${eventId}/${seatPath(seat)}/${approval.signature}`,
  /** What the door's screen shows guests, for one code. */
  checkIn: (eventId: string, approval: Approval & { kind: "door" }) =>
    `#/in/${eventId}/${approval.time}/${approval.signature}`,
  /** The door's screen: guests scan it to check themselves in. */
  screen: (eventId: string) => `#/screen/${eventId}`,
  admin: "#/admin",
};

export const link = (hash: string) => `${location.origin}${location.pathname}${hash}`;

export function go(hash: string): void {
  location.hash = hash;
}

const subscribe = (listener: () => void) => {
  const onChange = () => {
    scrollTo(0, 0);
    listener();
  };
  addEventListener("hashchange", onChange);
  return () => removeEventListener("hashchange", onChange);
};

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => location.hash);
}
