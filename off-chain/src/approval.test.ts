import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { ed25519 } from "@noble/curves/ed25519";
import { describe, expect, it } from "vitest";

import {
  approvalMessage,
  badgeName,
  newScannerKey,
  signApproval,
  verifyApproval,
} from "./approval.js";

// The example in spec/seatlock.md, which the on-chain tests also check.
const SUBJECT = {
  eventId: "aa".repeat(28),
  attendeeKeyHash: "bb".repeat(28),
  seat: { txHash: "cc".repeat(32), outputIndex: 259 },
};
const SECRET = "01".repeat(32);
const SCANNER = "8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c";
const SIGNATURE =
  "e21cc6d16255a5629c34895cc8de0dd5dc69fd7bf7f62437449f73c0b0eb28b2" +
  "706de2041dbcfbd142e278c0ae0ff5dc295878d99d6313e88cfc8aebc7adc600";

describe("check-in approvals", () => {
  it("match the specification's example", () => {
    expect(bytesToHex(ed25519.getPublicKey(hexToBytes(SECRET)))).toBe(SCANNER);
    expect(approvalMessage(SUBJECT, true)).toBe(
      `${"aa".repeat(28)}${"bb".repeat(28)}${"cc".repeat(32)}010301`,
    );
    expect(signApproval(SECRET, SUBJECT, true)).toEqual({ signature: SIGNATURE, mintBadge: true });
    expect(verifyApproval(SCANNER, SUBJECT, { signature: SIGNATURE, mintBadge: true })).toBe(true);
  });

  it("cannot be used to add a badge, or for another seat, attendee or event", () => {
    const approval = { signature: SIGNATURE, mintBadge: true };
    const others = [
      { ...SUBJECT, eventId: "ab".repeat(28) },
      { ...SUBJECT, attendeeKeyHash: "ab".repeat(28) },
      { ...SUBJECT, seat: { ...SUBJECT.seat, txHash: "ab".repeat(32) } },
      { ...SUBJECT, seat: { ...SUBJECT.seat, outputIndex: 1 } },
    ];
    for (const other of others) expect(verifyApproval(SCANNER, other, approval)).toBe(false);
    expect(verifyApproval(SCANNER, SUBJECT, { ...approval, mintBadge: false })).toBe(false);
  });

  it("only count when signed by the event's scanner", () => {
    const approval = signApproval(newScannerKey().secretKey, SUBJECT, true);
    expect(verifyApproval(SCANNER, SUBJECT, approval)).toBe(false);
    expect(verifyApproval(SCANNER, SUBJECT, { signature: "not hex", mintBadge: true })).toBe(false);
  });

  it("refuse a malformed subject", () => {
    expect(() => approvalMessage({ ...SUBJECT, eventId: "aa" }, true)).toThrow(/Event id/);
    const seat = { ...SUBJECT.seat, outputIndex: 65536 };
    expect(() => approvalMessage({ ...SUBJECT, seat }, true)).toThrow(/two bytes/);
  });
});

it("ties a badge to one event and one attendee", () => {
  const badge = badgeName(SUBJECT.eventId, SUBJECT.attendeeKeyHash);
  expect(badge).toMatch(/^[0-9a-f]{64}$/);
  expect(badgeName(SUBJECT.eventId, "ab".repeat(28))).not.toBe(badge);
  expect(badgeName("ab".repeat(28), SUBJECT.attendeeKeyHash)).not.toBe(badge);
});
