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
    record.status === "active" ? mConStr0([]) : mConStr1([]),
  ]);
}

export function seatToData(eventId: string, attendee: string): Data {
  return mConStr0([eventId, addressToData(attendee)]);
}

export function revenueToData(eventId: string, seat: OutRef): Data {
  return mConStr1([eventId, outRefToData(seat)]);
}

export const eventRedeemer = {
  updateScanner: (key: string): Data => mConStr0([key]),
  cancel: (): Data => mConStr1([]),
};

export const vaultRedeemer = {
  claim: ({ signature, mintBadge }: Approval): Data => mConStr0([signature, bool(mintBadge)]),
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

export function decodeEvent(cbor: string): EventRecord {
  const f = fieldsOf(deserializeDatum<PlutusJson>(cbor), 0, 15);
  const status = constrIndex(f[14]);
  if (status !== 0 && status !== 1) throw new Error("Unknown event status");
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
    status: status === 0 ? "active" : "cancelled",
  };
}

export type VaultDatum =
  | { kind: "seat"; eventId: string; attendee: string; attendeeKeyHash: string | null }
  | { kind: "revenue"; eventId: string; seat: OutRef };

/** Decode a vault UTxO's datum. Throws if it is neither a seat nor revenue. */
export function decodeVault(cbor: string, networkId: 0 | 1): VaultDatum {
  const json = deserializeDatum<PlutusJson>(cbor);
  if (constrIndex(json) === 1) {
    const [eventId, seat] = fieldsOf(json, 1, 2);
    return { kind: "revenue", eventId: bytesOf(eventId, 28), seat: outRefOf(seat) };
  }
  const [eventId, address] = fieldsOf(json, 0, 2);
  const [payment] = fieldsOf(address, 0, 2);
  const credential = credentialOf(payment);
  return {
    kind: "seat",
    eventId: bytesOf(eventId, 28),
    attendee: serializeAddressObj(address as unknown as PubKeyAddress, networkId),
    attendeeKeyHash: credential.kind === "key" ? credential.hash : null,
  };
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
