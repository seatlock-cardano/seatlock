import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { ed25519 } from "@noble/curves/ed25519";
import { describe, expect, it } from "vitest";

import {
  approvalMessage,
  badgeName,
  doorMessage,
  newScannerKey,
  signApproval,
  signDoorCode,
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
// The door code example in spec/seatlock.md.
const DOOR_TIME = 1_060_000;
const DOOR_SIGNATURE =
  "346faf2f550c5df3747dbb92df42492eab28b1fb130e7733068456ec1bbed868" +
  "f4d3e9c7c2e2769dad5d59ed60f4c4e05842b9a52afa980806305928513beb09";

describe("check-in approvals", () => {
  it("match the specification's example", () => {
    expect(bytesToHex(ed25519.getPublicKey(hexToBytes(SECRET)))).toBe(SCANNER);
    expect(approvalMessage(SUBJECT)).toBe(
      `${"aa".repeat(28)}${"bb".repeat(28)}${"cc".repeat(32)}010301`,
    );
    const approval = { kind: "seat" as const, signature: SIGNATURE };
    expect(signApproval(SECRET, SUBJECT)).toEqual(approval);
    expect(verifyApproval(SCANNER, SUBJECT, approval)).toBe(true);
  });

  it("cannot be used for another seat, attendee or event", () => {
    const approval = { kind: "seat" as const, signature: SIGNATURE };
    const others = [
      { ...SUBJECT, eventId: "ab".repeat(28) },
      { ...SUBJECT, attendeeKeyHash: "ab".repeat(28) },
      { ...SUBJECT, seat: { ...SUBJECT.seat, txHash: "ab".repeat(32) } },
      { ...SUBJECT, seat: { ...SUBJECT.seat, outputIndex: 1 } },
    ];
    for (const other of others) expect(verifyApproval(SCANNER, other, approval)).toBe(false);
  });

  it("only count when signed by the event's scanner", () => {
    const approval = signApproval(newScannerKey().secretKey, SUBJECT);
    expect(verifyApproval(SCANNER, SUBJECT, approval)).toBe(false);
    expect(verifyApproval(SCANNER, SUBJECT, { kind: "seat", signature: "not hex" })).toBe(false);
  });

  it("refuse a malformed subject", () => {
    expect(() => approvalMessage({ ...SUBJECT, eventId: "aa" })).toThrow(/Event id/);
    const seat = { ...SUBJECT.seat, outputIndex: 65536 };
    expect(() => approvalMessage({ ...SUBJECT, seat })).toThrow(/two bytes/);
  });
});

describe("door codes", () => {
  it("match the specification's example", () => {
    expect(doorMessage(SUBJECT.eventId, DOOR_TIME)).toBe(
      `${"aa".repeat(28)}646f6f720000000000102ca0`,
    );
    const code = { kind: "door" as const, time: DOOR_TIME, signature: DOOR_SIGNATURE };
    expect(signDoorCode(SECRET, SUBJECT.eventId, DOOR_TIME)).toEqual(code);
  });

  it("let in any guest of the event, but only at their time", () => {
    const code = signDoorCode(SECRET, SUBJECT.eventId, DOOR_TIME);
    expect(verifyApproval(SCANNER, SUBJECT, code)).toBe(true);
    const anyone = { ...SUBJECT, attendeeKeyHash: "ab".repeat(28) };
    expect(verifyApproval(SCANNER, anyone, code)).toBe(true);
    expect(verifyApproval(SCANNER, SUBJECT, { ...code, time: DOOR_TIME + 1 })).toBe(false);
    const other = { ...SUBJECT, eventId: "ab".repeat(28) };
    expect(verifyApproval(SCANNER, other, code)).toBe(false);
  });

  it("are not seat approvals", () => {
    const code = signDoorCode(SECRET, SUBJECT.eventId, DOOR_TIME);
    expect(verifyApproval(SCANNER, SUBJECT, { kind: "seat", signature: code.signature })).toBe(
      false,
    );
  });
});

it("ties a badge to one event and one attendee", () => {
  const badge = badgeName(SUBJECT.eventId, SUBJECT.attendeeKeyHash);
  expect(badge).toMatch(/^[0-9a-f]{64}$/);
  expect(badgeName(SUBJECT.eventId, "ab".repeat(28))).not.toBe(badge);
  expect(badgeName("ab".repeat(28), SUBJECT.attendeeKeyHash)).not.toBe(badge);
});
