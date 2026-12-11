import { vestingDatumToData } from "@contracts-library/meshjs";
import { type Data, MeshWallet, serializeData } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { bundledBlueprint } from "./blueprint.generated.js";
import {
  decodeEvent,
  decodeVault,
  decodeVesting,
  eventToData,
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
  it.each(["active", "cancelled"] as const)("an %s event", (status) => {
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

  it("revenue", () => {
    expect(decodeVault(cbor(revenueToData(EVENT_ID, REF)), 0)).toEqual({
      kind: "revenue",
      eventId: EVENT_ID,
      seat: REF,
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

  it("events", () => {
    expect(shape("EventDatum")).toEqual([
      [
        "EventDatum",
        "seed",
        "name",
        "organizer",
        "beneficiary",
        "scanner_key",
        "deposit",
        "ticket_price",
        "event_start",
        "event_end",
        "claim_deadline",
        "forfeit_fee_bps",
        "revenue_fee_bps",
        "settle_delay",
        "vesting_duration",
        "status",
      ],
    ]);
    expect(shape("EventStatus")).toEqual([["Active"], ["Cancelled"]]);
    expect(shape("EventRedeemer")).toEqual([["UpdateScanner", "key"], ["Cancel"]]);
  });

  it("the vault", () => {
    expect(shape("VaultDatum")).toEqual([
      ["SeatDatum", "event_id", "attendee"],
      ["RevenueDatum", "event_id", "seat"],
    ]);
    expect(shape("VaultRedeemer")).toEqual([
      ["Claim", "signature", "mint_badge"],
      ["Sweep"],
      ["Refund"],
      ["Settle"],
    ]);
  });
});
