import { vestingDatumToData } from "@contracts-library/meshjs";
import { type Data, MeshWallet, serializeData } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { bundledBlueprint } from "./blueprint.generated.js";
import {
  decodeEvent,
  decodeInfo,
  decodeVault,
  decodeVesting,
  eventToData,
  infoToData,
  revenueToData,
  seatToData,
  tryDecode,
} from "./data.js";
import type { EventRecord } from "./types.js";

const EVENT_ID = "aa".repeat(28);
const REF = { txHash: "cc".repeat(32), outputIndex: 3 };
const cbor = (data: Data) => serializeData(data, "Mesh");

const RECORD: EventRecord = {
  seed: REF,
  name: "Fête du café ☕",
  organizer: "01".repeat(28),
  beneficiary: { kind: "script", hash: "02".repeat(28) },
  scannerKey: "03".repeat(32),
  deposit: 10_000_000n,
  ticketPrice: 25_000_000n,
  eventStart: 1_800_000_000_000,
  eventEnd: 1_800_000_000_001,
  claimDeadline: 1_800_000_000_002,
  forfeitFeeBps: 1000,
  revenueFeeBps: 200,
  settleDelay: 86_400_000,
  vestingDuration: 604_800_000,
  capacity: 60,
  guests: ["05".repeat(28), "06".repeat(28)],
  reports: ["06".repeat(28)],
  status: "active",
};

let baseAddress: string;
let enterpriseAddress: string;
beforeAll(async () => {
  const words = [...Array(23).fill("abandon"), "art"];
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await wallet.init();
  baseAddress = await wallet.getChangeAddress();
  enterpriseAddress = wallet.addresses.enterpriseAddressBech32!;
});

describe("datums survive a round trip", () => {
  it.each(["active", "cancelled", "confirmed"] as const)("an %s event", (status) => {
    const record = { ...RECORD, status };
    expect(decodeEvent(cbor(eventToData(record)))).toEqual(record);
  });

  it("an event whose beneficiary is a key", () => {
    const record: EventRecord = { ...RECORD, beneficiary: { kind: "key", hash: "04".repeat(28) } };
    expect(decodeEvent(cbor(eventToData(record)))).toEqual(record);
  });

  it("a seat, with the attendee's stake key or without", () => {
    for (const attendee of [baseAddress, enterpriseAddress]) {
      expect(decodeVault(cbor(seatToData(EVENT_ID, attendee)), 0)).toEqual({
        kind: "seat",
        eventId: EVENT_ID,
        attendee,
        attendeeKeyHash: expect.stringMatching(/^[0-9a-f]{56}$/),
      });
    }
  });

  it("an event nobody has joined yet", () => {
    const record: EventRecord = { ...RECORD, guests: [], reports: [] };
    expect(decodeEvent(cbor(eventToData(record)))).toEqual(record);
  });

  it("an event's details UTxO", () => {
    expect(decodeInfo(cbor(infoToData("01".repeat(28))))).toBe("01".repeat(28));
    expect(tryDecode(cbor(eventToData(RECORD)), decodeInfo)).toBeNull();
    expect(tryDecode(cbor(infoToData("01".repeat(28))), decodeEvent)).toBeNull();
  });

  it("revenue", () => {
    expect(decodeVault(cbor(revenueToData(EVENT_ID, REF, baseAddress)), 0)).toEqual({
      kind: "revenue",
      eventId: EVENT_ID,
      seat: REF,
      attendee: baseAddress,
    });
  });

  it("a vesting payout", () => {
    const payout = {
      beneficiary: { kind: "key" as const, hash: "01".repeat(28) },
      locker: { kind: "script" as const, hash: "02".repeat(28) },
      vesting: [{ policyId: "", assetName: "", total: 45_000_000n }],
      startTime: 1,
      endTime: 2,
      recoveryTime: 3,
    };
    expect(decodeVesting(cbor(vestingDatumToData(payout)))).toEqual(payout);
  });
});

it("ignores data that does not fit, since anyone can send some", () => {
  const seat = cbor(seatToData(EVENT_ID, baseAddress));
  const shortId = cbor(seatToData("aa", baseAddress));
  const decode = (c: string) => decodeVault(c, 0);
  expect(tryDecode(undefined, decode)).toBeNull();
  expect(tryDecode("00", decode)).toBeNull();
  expect(tryDecode("zz", decode)).toBeNull();
  expect(tryDecode(shortId, decode)).toBeNull();
  expect(tryDecode(seat, decodeEvent)).toBeNull();
  expect(tryDecode(seat, decode)).not.toBeNull();
});

// The blueprint is the contract with the validators: catch a field or
// constructor that moves.
describe.runIf(bundledBlueprint !== null)("data matches the blueprint", () => {
  type Schema = { anyOf: { title: string; index: number; fields: { title?: string }[] }[] };
  const shape = (name: string) =>
    (bundledBlueprint!.definitions as Record<string, Schema>)[`seatlock/types/${name}`]!.anyOf
      .slice()
      .sort((a, b) => a.index - b.index)
      .map((c) => [c.title, ...c.fields.map((f) => f.title)]);

  // The event script takes any datum (a record or a details UTxO), so the
  // blueprint does not describe EventDatum: the round trips above, and the
  // on-chain tests, cover it.
  it("events", () => {
    expect(shape("EventRedeemer")).toEqual([
      ["UpdateScanner", "key"],
      ["Cancel"],
      ["Register", "guest"],
      ["Report", "guest"],
      ["Confirm"],
      ["Decide", "approve"],
      ["UpdateDetails"],
      ["Unregister", "guest"],
    ]);
  });

  it("the vault", () => {
    expect(shape("VaultDatum")).toEqual([
      ["SeatDatum", "event_id", "attendee"],
      ["RevenueDatum", "event_id", "seat", "attendee"],
    ]);
    expect(shape("Approval")).toEqual([
      ["ForSeat", "signature"],
      ["AtDoor", "time", "signature"],
    ]);
    expect(shape("VaultRedeemer")).toEqual([
      ["Claim", "approval"],
      ["Sweep"],
      ["Refund"],
      ["Settle"],
    ]);
  });
});
