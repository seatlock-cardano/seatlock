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

/** The 91-byte approval message, in hex. */
export function approvalMessage(subject: ApprovalSubject, mintBadge: boolean): string {
  const { outputIndex } = subject.seat;
  if (!Number.isInteger(outputIndex) || outputIndex < 0 || outputIndex > 0xffff) {
    throw new Error("Output index must fit in two bytes");
  }
  return (
    fixed(subject.eventId, 28, "Event id") +
    fixed(subject.attendeeKeyHash, 28, "Attendee key hash") +
    fixed(subject.seat.txHash, 32, "Transaction id") +
    outputIndex.toString(16).padStart(4, "0") +
    (mintBadge ? "01" : "00")
  );
}

/**
 * Approve a seat's check-in. Pass `mintBadge: true` for an attendee's first
 * seat at the event, and false for any others.
 */
export function signApproval(
  secretKey: string,
  subject: ApprovalSubject,
  mintBadge: boolean,
): Approval {
  const message = hexToBytes(approvalMessage(subject, mintBadge));
  return { signature: bytesToHex(ed25519.sign(message, hexToBytes(secretKey))), mintBadge };
}

export function verifyApproval(
  scannerKey: string,
  subject: ApprovalSubject,
  approval: Approval,
): boolean {
  try {
    return ed25519.verify(
      hexToBytes(approval.signature),
      hexToBytes(approvalMessage(subject, approval.mintBadge)),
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
