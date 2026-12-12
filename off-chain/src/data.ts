import {
  addressToData,
  type Credential,
  credentialToData,
  type VestingDatum,
} from "@contracts-library/meshjs";
import {
  type Data,
  deserializeDatum,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  mConStr,
  type PubKeyAddress,
  serializeAddressObj,
} from "@meshsdk/core";

import { bytesToHex, hexToBytes } from "@noble/hashes/utils";

import type { Approval, EventRecord, OutRef } from "./types.js";

// Plutus data, mirroring on-chain/lib/seatlock/types.ak. The order of
// constructors and fields is the contract with the validators.

// ------------------------------------------------------------------- Encoding

const bool = (value: boolean): Data => (value ? mConStr1([]) : mConStr0([]));

/** An `OutputReference`. Also the tag on an output that pays for a seat. */
export function outRefToData(ref: OutRef): Data {
  return mConStr0([ref.txHash, ref.outputIndex]);
}

const STATUS = ["active", "cancelled", "confirmed"] as const;

export function eventToData(record: EventRecord): Data {
  return mConStr0([
    outRefToData(record.seed),
    bytesToHex(new TextEncoder().encode(record.name)),
    record.organizer,
    credentialToData(record.beneficiary),
    record.scannerKey,
    record.deposit,
    record.ticketPrice,
    record.eventStart,
    record.eventEnd,
    record.claimDeadline,
    record.forfeitFeeBps,
    record.revenueFeeBps,
    record.settleDelay,
    record.vestingDuration,
    record.capacity,
    record.guests,
    record.reports,
    mConStr(STATUS.indexOf(record.status), []),
  ]);
}

/** The datum of an event's details UTxO. */
export function infoToData(organizer: string): Data {
  return mConStr0([organizer]);
}

export function seatToData(eventId: string, attendee: string): Data {
  return mConStr0([eventId, addressToData(attendee)]);
}

export function revenueToData(eventId: string, seat: OutRef, attendee: string): Data {
  return mConStr1([eventId, outRefToData(seat), addressToData(attendee)]);
}

export const eventRedeemer = {
  updateScanner: (key: string): Data => mConStr0([key]),
  cancel: (): Data => mConStr1([]),
  register: (guest: string): Data => mConStr2([guest]),
  report: (guest: string): Data => mConStr3([guest]),
  confirm: (): Data => mConStr(4, []),
  decide: (approve: boolean): Data => mConStr(5, [bool(approve)]),
  updateDetails: (): Data => mConStr(6, []),
  unregister: (guest: string): Data => mConStr(7, [guest]),
};

function approvalToData(approval: Approval): Data {
  return approval.kind === "seat"
    ? mConStr0([approval.signature])
    : mConStr1([approval.time, approval.signature]);
}

export const vaultRedeemer = {
  claim: (approval: Approval): Data => mConStr0([approvalToData(approval)]),
  sweep: (): Data => mConStr1([]),
  refund: (): Data => mConStr2([]),
  settle: (): Data => mConStr3([]),
};

// ------------------------------------------------------------------- Decoding

/** Plutus data as Mesh decodes it. */
export type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  list?: PlutusJson[];
  bytes?: string;
  int?: number | bigint;
};

/**
 * A constructor's index, or null for any other value. Every JS object inherits
 * a `constructor` property, so check its type, not its presence.
 */
export function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint" ? Number(index) : null;
}

function fieldsOf(value: PlutusJson | undefined, index: number, count: number): PlutusJson[] {
  const fields = value?.fields;
  if (constrIndex(value) !== index || fields?.length !== count) {
    throw new Error(`Expected constructor ${index} with ${count} fields`);
  }
  return fields;
}

function bytesOf(value: PlutusJson | undefined, length?: number): string {
  const bytes = value?.bytes;
  if (typeof bytes !== "string" || (length !== undefined && bytes.length !== length * 2)) {
    throw new Error(`Expected ${length ?? "any number of"} bytes`);
  }
  return bytes;
}

function bigintOf(value: PlutusJson | undefined): bigint {
  if (value?.int === undefined) throw new Error("Expected an integer");
  return BigInt(value.int);
}

function numberOf(value: PlutusJson | undefined): number {
  const number = Number(bigintOf(value));
  if (!Number.isSafeInteger(number)) throw new Error("Integer out of range");
  return number;
}

function credentialOf(value: PlutusJson | undefined): Credential {
  const isKey = constrIndex(value) === 0;
  const [hash] = fieldsOf(value, isKey ? 0 : 1, 1);
  return { kind: isKey ? "key" : "script", hash: bytesOf(hash, 28) };
}

function outRefOf(value: PlutusJson | undefined): OutRef {
  const [txHash, outputIndex] = fieldsOf(value, 0, 2);
  return { txHash: bytesOf(txHash, 32), outputIndex: numberOf(outputIndex) };
}

function keysOf(value: PlutusJson | undefined): string[] {
  const list = value?.list;
  if (list === undefined) throw new Error("Expected a list");
  return list.map((item) => bytesOf(item, 28));
}

export function decodeEvent(cbor: string): EventRecord {
  const f = fieldsOf(deserializeDatum<PlutusJson>(cbor), 0, 18);
  const status = STATUS[constrIndex(f[17]) ?? -1];
  if (status === undefined) throw new Error("Unknown event status");
  return {
    seed: outRefOf(f[0]),
    // Not strict: an odd name must not make an event unreadable.
    name: new TextDecoder("utf-8", { ignoreBOM: true }).decode(hexToBytes(bytesOf(f[1]))),
    organizer: bytesOf(f[2], 28),
    beneficiary: credentialOf(f[3]),
    scannerKey: bytesOf(f[4], 32),
    deposit: bigintOf(f[5]),
    ticketPrice: bigintOf(f[6]),
    eventStart: numberOf(f[7]),
    eventEnd: numberOf(f[8]),
    claimDeadline: numberOf(f[9]),
    forfeitFeeBps: numberOf(f[10]),
    revenueFeeBps: numberOf(f[11]),
    settleDelay: numberOf(f[12]),
    vestingDuration: numberOf(f[13]),
    capacity: numberOf(f[14]),
    guests: keysOf(f[15]),
    reports: keysOf(f[16]),
    status,
  };
}

/** The organizer of a details UTxO. Throws if the datum is not one. */
export function decodeInfo(cbor: string): string {
  const [organizer] = fieldsOf(deserializeDatum<PlutusJson>(cbor), 0, 1);
  return bytesOf(organizer, 28);
}

export type VaultDatum =
  | { kind: "seat"; eventId: string; attendee: string; attendeeKeyHash: string | null }
  | { kind: "revenue"; eventId: string; seat: OutRef; attendee: string };

function addressOf(value: PlutusJson | undefined, networkId: 0 | 1) {
  const [payment] = fieldsOf(value, 0, 2);
  const credential = credentialOf(payment);
  return {
    address: serializeAddressObj(value as unknown as PubKeyAddress, networkId),
    keyHash: credential.kind === "key" ? credential.hash : null,
  };
}

/** Decode a vault UTxO's datum. Throws if it is neither a seat nor revenue. */
export function decodeVault(cbor: string, networkId: 0 | 1): VaultDatum {
  const json = deserializeDatum<PlutusJson>(cbor);
  if (constrIndex(json) === 1) {
    const [eventId, seat, attendee] = fieldsOf(json, 1, 3);
    return {
      kind: "revenue",
      eventId: bytesOf(eventId, 28),
      seat: outRefOf(seat),
      attendee: addressOf(attendee, networkId).address,
    };
  }
  const [eventId, attendee] = fieldsOf(json, 0, 2);
  const { address, keyHash } = addressOf(attendee, networkId);
  return { kind: "seat", eventId: bytesOf(eventId, 28), attendee: address, attendeeKeyHash: keyHash };
}

/** Decode a contracts-library linear vesting datum. */
export function decodeVesting(cbor: string): VestingDatum {
  const f = fieldsOf(deserializeDatum<PlutusJson>(cbor), 0, 6);
  const bundle = f[2]?.list;
  if (bundle === undefined) throw new Error("Expected a list of assets");
  return {
    beneficiary: credentialOf(f[0]),
    locker: credentialOf(f[1]),
    vesting: bundle.map((asset) => {
      const [policyId, assetName, total] = fieldsOf(asset, 0, 3);
      return {
        policyId: bytesOf(policyId),
        assetName: bytesOf(assetName),
        total: bigintOf(total),
      };
    }),
    startTime: numberOf(f[3]),
    endTime: numberOf(f[4]),
    recoveryTime: numberOf(f[5]),
  };
}

/** Run a decoder on data anyone may have written: null if it does not fit. */
export function tryDecode<T>(cbor: string | undefined, decode: (cbor: string) => T): T | null {
  if (!cbor) return null;
  try {
    return decode(cbor);
  } catch {
    return null;
  }
}
