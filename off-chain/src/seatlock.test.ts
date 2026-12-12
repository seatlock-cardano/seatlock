import { type UTxO, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { eventToData, infoToData } from "./data.js";
import { EVENT_TOKEN_NAME, INFO_TOKEN_NAME } from "./scripts.js";
import { SeatLock } from "./seatlock.js";
import type { ChainProvider, EventRecord } from "./types.js";

const SEED = { txHash: "cc".repeat(32), outputIndex: 1 };
const FORGED_ID = "ab".repeat(28);
const RECORD: EventRecord = {
  seed: SEED,
  name: "Cardano Meetup",
  organizer: "01".repeat(28),
  beneficiary: { kind: "key", hash: "01".repeat(28) },
  scannerKey: "03".repeat(32),
  deposit: 10_000_000n,
  ticketPrice: 0n,
  eventStart: 1,
  eventEnd: 2,
  claimDeadline: 3,
  forfeitFeeBps: 1000,
  revenueFeeBps: 200,
  settleDelay: 0,
  vestingDuration: 1,
  capacity: 60,
  guests: [],
  reports: [],
  status: "active",
};

/** Only the event script's UTxOs matter here. */
function seatlockSeeing(utxos: UTxO[]): SeatLock {
  return new SeatLock({
    provider: { fetchAddressUTxOs: async () => utxos } as unknown as ChainProvider,
    network: "preprod",
    deployment: {
      settings: { seedUtxo: SEED, authKeyHash: "00".repeat(28), applyDelay: 0 },
      feeAddress: "addr_test1vqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqd9tg5t",
    },
  });
}

const eventUtxo = (policyId: string, plutusData?: string): UTxO => ({
  input: { txHash: "dd".repeat(32), outputIndex: 0 },
  output: {
    address: "",
    amount: [
      { unit: "lovelace", quantity: "3000000" },
      { unit: policyId + EVENT_TOKEN_NAME, quantity: "1" },
    ],
    plutusData: plutusData ?? serializeData(eventToData(RECORD), "Mesh"),
  },
});

const infoUtxo = (policyId: string, organizer = RECORD.organizer): UTxO => ({
  input: { txHash: "ee".repeat(32), outputIndex: 1 },
  output: {
    address: "",
    amount: [
      { unit: "lovelace", quantity: "2000000" },
      { unit: policyId + INFO_TOKEN_NAME, quantity: "1" },
    ],
    plutusData: serializeData(infoToData(organizer), "Mesh"),
  },
});

describe.runIf(hasBundledBlueprint())("finding events", () => {
  it("returns a genuine one, with its details UTxO", async () => {
    const eventId = seatlockSeeing([]).eventIdOf(SEED);
    const info = infoUtxo(eventId);
    const seatlock = seatlockSeeing([eventUtxo(eventId), info, infoUtxo(FORGED_ID)]);
    expect(await seatlock.getEvent(eventId)).toMatchObject({ eventId, record: RECORD, info });
    expect(await seatlock.listEvents()).toHaveLength(1);
  });

  it("ignores a forged one, and one that cannot be read", async () => {
    const seatlock = seatlockSeeing([eventUtxo(FORGED_ID), eventUtxo(FORGED_ID, "00")]);
    expect(await seatlock.getEvent(FORGED_ID)).toBeNull();
    expect(await seatlock.getEvent(seatlock.eventIdOf(SEED))).toBeNull();
    expect(await seatlock.listEvents()).toEqual([]);
  });

  it("does not take details from a forged details UTxO", async () => {
    const eventId = seatlockSeeing([]).eventIdOf(SEED);
    const forged = infoUtxo(FORGED_ID);
    const seatlock = seatlockSeeing([eventUtxo(eventId), forged]);
    expect(await seatlock.getEvent(eventId)).toMatchObject({ eventId, info: null });
  });

  it("ignores an id that is not one", async () => {
    expect(await seatlockSeeing([]).getEvent("lovelace")).toBeNull();
  });
});
