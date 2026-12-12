import { ed25519 } from "@noble/curves/ed25519";
import { blake2b } from "@noble/hashes/blake2b";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";

import type { Approval, OutRef } from "./types.js";

// Check-in approvals: what a door scanner signs. The format is fixed by
// "Approval message" in spec/seatlock.md.

/** What a scanner signs for: one seat. */
export type ApprovalSubject = {
  eventId: string;
  attendeeKeyHash: string;
  seat: OutRef;
};

export type ScannerKey = {
  /** 32-byte seed, in hex. Keep it on the scanner devices only. */
  secretKey: string;
  /** Goes in the event record as `scannerKey`. */
  publicKey: string;
};

export function newScannerKey(): ScannerKey {
  const secret = ed25519.utils.randomPrivateKey();
  return {
    secretKey: bytesToHex(secret),
    publicKey: bytesToHex(ed25519.getPublicKey(secret)),
  };
}

/** The public key of a scanner's secret key. */
export function scannerPublicKey(secretKey: string): string {
  return bytesToHex(ed25519.getPublicKey(hexToBytes(secretKey)));
}

function fixed(hex: string, length: number, name: string): string {
  if (!new RegExp(`^[0-9a-f]{${length * 2}}$`).test(hex)) {
    throw new Error(`${name} must be ${length} bytes of lowercase hex`);
  }
  return hex;
}

/**
 * The 91-byte approval message, in hex. Its last byte was a badge flag in v1;
 * every check-in now mints a badge, so it is always 01.
 */
export function approvalMessage(subject: ApprovalSubject): string {
  const { outputIndex } = subject.seat;
  if (!Number.isInteger(outputIndex) || outputIndex < 0 || outputIndex > 0xffff) {
    throw new Error("Output index must fit in two bytes");
  }
  return (
    fixed(subject.eventId, 28, "Event id") +
    fixed(subject.attendeeKeyHash, 28, "Attendee key hash") +
    fixed(subject.seat.txHash, 32, "Transaction id") +
    outputIndex.toString(16).padStart(4, "0") +
    "01"
  );
}

/** Let one seat in: the door scanned this guest's ticket. */
export function signApproval(secretKey: string, subject: ApprovalSubject): Approval {
  const message = hexToBytes(approvalMessage(subject));
  return { kind: "seat", signature: bytesToHex(ed25519.sign(message, hexToBytes(secretKey))) };
}

/** How long a door code stays valid on chain: 2 minutes. */
export const DOOR_CODE_LIFE_MS = 120_000;

/** How often a door screen shows a new code: every 15 seconds. */
export const DOOR_CODE_EVERY_MS = 15_000;

/** The 40-byte door message for `time`, in hex. See "Door message" in the spec. */
export function doorMessage(eventId: string, time: number): string {
  if (!Number.isSafeInteger(time) || time < 0) throw new Error("A door code needs a time");
  return fixed(eventId, 28, "Event id") + "646f6f72" + time.toString(16).padStart(16, "0");
}

/**
 * The code a door screen shows at `time`. Any registered guest can check in
 * with it, with their own wallet, for `DOOR_CODE_LIFE_MS`.
 */
export function signDoorCode(secretKey: string, eventId: string, time: number): Approval {
  const message = hexToBytes(doorMessage(eventId, time));
  return { kind: "door", time, signature: bytesToHex(ed25519.sign(message, hexToBytes(secretKey))) };
}

/** Whether the event's scanner made this approval, for this seat. */
export function verifyApproval(
  scannerKey: string,
  subject: ApprovalSubject,
  approval: Approval,
): boolean {
  try {
    const message =
      approval.kind === "seat"
        ? approvalMessage(subject)
        : doorMessage(subject.eventId, approval.time);
    return ed25519.verify(
      hexToBytes(approval.signature),
      hexToBytes(message),
      hexToBytes(scannerKey),
    );
  } catch {
    return false; // malformed key or signature
  }
}

/** The asset name of an attendee's badge for an event, in hex. */
export function badgeName(eventId: string, attendeeKeyHash: string): string {
  return bytesToHex(blake2b(hexToBytes(eventId + attendeeKeyHash), { dkLen: 32 }));
}
