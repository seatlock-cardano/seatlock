import type { Credential } from "@contracts-library/meshjs";
import type { IFetcher, ISubmitter, UTxO } from "@meshsdk/core";

export type { Credential };

/**
 * Reads the chain and submits transactions. Every Mesh provider does both. Give
 * a MeshWallet the same provider object: its UTxO reads are cached for 10 s,
 * and a submit clears that cache.
 */
export type ChainProvider = IFetcher & ISubmitter;

/** A transaction output's reference. */
export type OutRef = { txHash: string; outputIndex: number };

/**
 * `active`: open, or waiting to be confirmed. `cancelled`: everyone can be
 * refunded. `confirmed`: proven held; the organizer can be paid.
 */
export type EventStatus = "active" | "cancelled" | "confirmed";

/**
 * An event's terms. Amounts are lovelace, times are POSIX milliseconds, and
 * hashes and keys are hex. See `EventDatum` in spec/seatlock.md.
 */
export type EventTerms = {
  /** Shown to attendees. Not unique, and proves nothing about who runs it. */
  name: string;
  /** Key hash of the organizer. */
  organizer: string;
  /** Receives the vested payout. */
  beneficiary: Credential;
  /** Ed25519 public key that signs check-in approvals. */
  scannerKey: string;
  /** Returned to the attendee at check-in. Free events only: 0 for paid ones. */
  deposit: bigint;
  /** 0 for free events. A no-show loses it. */
  ticketPrice: bigint;
  /** Check-in opens. */
  eventStart: number;
  eventEnd: number;
  /** Check-in closes. */
  claimDeadline: number;
  /** Platform's share of forfeited deposits (free events), in basis points. */
  forfeitFeeBps: number;
  /** Platform's share of revenue (paid events), in basis points. */
  revenueFeeBps: number;
  /** Time from `eventEnd` until revenue can be settled. */
  settleDelay: number;
  /** How long the payout takes to vest. */
  vestingDuration: number;
  /** The most guests who can register, 1 to 60. */
  capacity: number;
};

export type EventRecord = EventTerms & {
  /** The output spent to create the event. Proves the event id is genuine. */
  seed: OutRef;
  /** Key hashes of the registered guests, newest first. One seat each. */
  guests: string[];
  /** Key hashes of the guests who reported a problem, newest first. */
  reports: string[];
  status: EventStatus;
};

/** An event found on chain. */
export type SeatLockEvent = {
  /** Policy id of the Event NFT. Share this to invite attendees. */
  eventId: string;
  record: EventRecord;
  utxo: UTxO;
  /** The details UTxO, which carries what the organizer says about the event. */
  info: UTxO | null;
};

/** One registration found on chain. */
export type Seat = {
  ref: OutRef;
  eventId: string;
  /** The attendee's address, in bech32. */
  attendee: string;
  /** The attendee's key hash, or null for a script address (it cannot check in). */
  attendeeKeyHash: string | null;
  utxo: UTxO;
};

/** Ticket money waiting to be settled, or refunded to `attendee`. */
export type Revenue = {
  ref: OutRef;
  eventId: string;
  /** Who paid it, in bech32. */
  attendee: string;
  lovelace: bigint;
  utxo: UTxO;
};

/**
 * A door scanner's decision to let a guest in: it scanned their ticket, or the
 * guest scanned the code the door showed at `time`.
 */
export type Approval =
  | { kind: "seat"; signature: string }
  | { kind: "door"; time: number; signature: string };
