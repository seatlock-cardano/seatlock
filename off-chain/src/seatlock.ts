import {
  claimParts,
  requiredRemainder,
  type VestingDatum,
  vestingDatumToData,
  vestingScriptAddress,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  type Data,
  deserializeAddress,
  guard,
  minCoin,
  mConStr0,
  metadata,
  mint,
  type NetworkInput,
  output,
  type PartEntry,
  referenceInput,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
  type ValueInput,
} from "@meshsdk/core";

import { badgeName, verifyApproval } from "./approval.js";
import {
  decodeEvent,
  decodeVault,
  decodeVesting,
  eventRedeemer,
  eventToData,
  outRefToData,
  revenueToData,
  seatToData,
  tryDecode,
  vaultRedeemer,
} from "./data.js";
import {
  DETAILS_LABEL,
  detailsFromMetadata,
  detailsProblems,
  detailsToMetadata,
  type EventDetails,
  fetchMetadata,
} from "./details.js";
import {
  EVENT_TOKEN_NAME,
  eventIdOf,
  eventNftScript,
  eventScript,
  formatOutRef,
  type ScriptWithHash,
  vaultScript,
} from "./scripts.js";
import {
  chainTime,
  findSettingsUtxo,
  type SettingsDeployment,
  type SettingsRef,
  settingsRefFor,
} from "./settings.js";
import { DEFAULT_TERMS, share, termsProblems } from "./terms.js";
import type {
  Approval,
  ChainProvider,
  EventRecord,
  EventTerms,
  OutRef,
  Revenue,
  Seat,
  SeatLockEvent,
} from "./types.js";

/**
 * How long a check-in, cancellation or scanner change can wait to be accepted.
 * A node refuses a bound too far in the future: 36 hours on a public network,
 * but 5 minutes on a Yaci devnet.
 */
const TTL_MS = 4 * 60_000;

/** How long after vesting ends the organizer can recover an unclaimed payout. */
const RECOVERY_DELAY_MS = 30 * 24 * 3_600_000;

/**
 * The most seats or revenue UTxOs spent in one transaction, so it stays within
 * the size and execution limits.
 */
export const MAX_BATCH = 8;

/** One SeatLock installation. Public data, safe to commit and to ship to a browser. */
export type Deployment = {
  /** The Settings instance that can pause sweeps and settlements. */
  settings: SettingsDeployment;
  /** Receives the platform's fees. */
  feeAddress: string;
};

/** What an organizer decides. Anything in `DEFAULT_TERMS` can be left out. */
export type NewEvent = Omit<EventTerms, "organizer" | "beneficiary" | keyof typeof DEFAULT_TERMS> &
  Partial<Pick<EventTerms, "beneficiary" | keyof typeof DEFAULT_TERMS>> & {
    /** What to tell people about it. */
    details?: EventDetails;
  };

/** A payout vesting to the connected wallet. */
export type Payout = {
  ref: OutRef;
  terms: VestingDatum;
  /** Lovelace still locked. */
  locked: bigint;
  /** Lovelace that can be claimed now. */
  claimable: bigint;
  utxo: UTxO;
};

export type SeatLockInput = {
  provider: ChainProvider;
  /** "preview", "preprod", "mainnet", or a devnet's `customNetwork(...)`. */
  network: NetworkInput;
  /** Pays, gets the change and signs. Leave it out to only read the chain. */
  wallet?: TxWallet;
  deployment: Deployment;
};

const amountOf = (utxo: UTxO, unit: string): bigint =>
  utxo.output.amount.reduce((sum, a) => (a.unit === unit ? sum + BigInt(a.quantity) : sum), 0n);
const lovelaceOf = (utxo: UTxO): bigint => amountOf(utxo, "lovelace");
const refOf = (utxo: UTxO): OutRef => ({ ...utxo.input });
const hasScript = (utxo: UTxO) => Boolean(utxo.output.scriptRef || utxo.output.scriptHash);
const keyHashOf = (address: string): string => deserializeAddress(address).pubKeyHash;
const inline = (data: Data) => ({ type: "inline" as const, data });

/** What a seat at this event must hold. */
export function seatPrice(terms: EventTerms): bigint {
  return terms.deposit + terms.ticketPrice;
}

/**
 * Whether a seat holds exactly what the event charges. Any other seat is not a
 * valid registration: do not count it. It can only be refunded.
 */
export function isWellFormed(seat: Seat, terms: EventTerms): boolean {
  return (
    seat.utxo.output.amount.length === 1 &&
    lovelaceOf(seat.utxo) === seatPrice(terms) &&
    !hasScript(seat.utxo)
  );
}

/**
 * The event a UTxO holds, or null. Anyone can send a forged record to the event
 * script, with a token of their own in place of the NFT. A genuine one holds the
 * NFT that its seed gives.
 */
function readEvent(utxo: UTxO): SeatLockEvent | null {
  const record = tryDecode(utxo.output.plutusData, decodeEvent);
  if (record === null) return null;
  const eventId = eventIdOf(record.seed);
  return amountOf(utxo, eventId + EVENT_TOKEN_NAME) === 1n ? { eventId, record, utxo } : null;
}

function checkBatch(items: readonly unknown[], name: string): void {
  if (items.length === 0) throw new Error(`There is no ${name} to process.`);
  if (items.length > MAX_BATCH) {
    throw new Error(`At most ${MAX_BATCH} at a time: got ${items.length} of ${name}.`);
  }
}

/**
 * Reads SeatLock events and builds their transactions.
 *
 * Each method that changes something returns a built, UNSIGNED transaction:
 * `await built.sign()`, then `await built.submit()`. Pass an event freshly read
 * with `getEvent`, because every transaction reads its current record.
 *
 * No Node-only dependencies, so it also runs in a browser.
 */
export class SeatLock {
  readonly eventAddress: string;
  readonly vaultAddress: string;
  /** Policy id of every badge. */
  readonly badgePolicyId: string;
  readonly settings: SettingsRef;

  private readonly provider: ChainProvider;
  private readonly wallet?: TxWallet;
  private readonly deployment: Deployment;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;
  private readonly event: ScriptWithHash;
  private readonly vault: ScriptWithHash;

  constructor({ provider, network, wallet, deployment }: SeatLockInput) {
    this.provider = provider;
    this.wallet = wallet;
    this.deployment = deployment;
    // Works out execution units with Mesh's local evaluator, so a transaction a
    // validator would reject fails to build.
    this.builder = new TxBuilder({ network, provider });
    this.networkId = this.builder.network.networkId === 1 ? 1 : 0;
    this.settings = settingsRefFor(deployment.settings, this.networkId);
    this.event = eventScript();
    this.vault = vaultScript(this.settings, deployment.feeAddress);
    this.eventAddress = this.builder.scriptAddress(this.event.script);
    this.vaultAddress = this.builder.scriptAddress(this.vault.script);
    this.badgePolicyId = this.vault.hash;
  }

  // ------------------------------------------------------------------- Reading

  /** The connected wallet's address, which its seats and events belong to, and its ADA. */
  async walletIdentity(): Promise<{ address: string; keyHash: string; lovelace: bigint }> {
    const { changeAddress, keyHash, utxos } = await this.payer();
    const lovelace = utxos.reduce((sum, utxo) => sum + BigInt(utxo.value.lovelace ?? 0), 0n);
    return { address: changeAddress, keyHash, lovelace };
  }

  /** The chain's clock, in POSIX milliseconds. */
  now(): Promise<number> {
    return chainTime(this.provider);
  }

  /** Find an event by its id, or null. Never returns a forged event. */
  async getEvent(eventId: string): Promise<SeatLockEvent | null> {
    if (!/^[0-9a-f]{56}$/.test(eventId)) return null;
    const unit = eventId + EVENT_TOKEN_NAME;
    const utxos = await this.provider.fetchAddressUTxOs(this.eventAddress, unit);
    return utxos.map(readEvent).find((event) => event?.eventId === eventId) ?? null;
  }

  /** Every event, whatever its status. Never returns a forged event. */
  async listEvents(): Promise<SeatLockEvent[]> {
    const utxos = await this.provider.fetchAddressUTxOs(this.eventAddress);
    return utxos.flatMap((utxo) => readEvent(utxo) ?? []);
  }

  /** What each event's organizer says about it, by event id. */
  async readDetails(events: readonly SeatLockEvent[]): Promise<Map<string, EventDetails>> {
    const found = await fetchMetadata(
      this.provider,
      events.map((event) => event.utxo.input.txHash),
    );
    return new Map(
      events.map(({ eventId, utxo }) => [
        eventId,
        detailsFromMetadata(eventId, found.get(utxo.input.txHash)),
      ]),
    );
  }

  /**
   * An event's registrations. Anyone can send a UTxO to the vault, so check
   * `isWellFormed` before counting one.
   */
  async listSeats(event: SeatLockEvent): Promise<Seat[]> {
    return (await this.listAllSeats()).filter((seat) => seat.eventId === event.eventId);
  }

  /** Every registration at every event. See `listSeats`. */
  async listAllSeats(): Promise<Seat[]> {
    return (await this.readVault()).flatMap(({ utxo, datum }) => {
      if (datum.kind !== "seat") return [];
      const { eventId, attendee, attendeeKeyHash } = datum;
      return [{ ref: refOf(utxo), eventId, attendee, attendeeKeyHash, utxo }];
    });
  }

  /** The events an address has a badge for. */
  async listBadges(
    attendee: string,
    events: readonly SeatLockEvent[],
  ): Promise<SeatLockEvent[]> {
    const utxos = await this.provider.fetchAddressUTxOs(attendee);
    const held = new Set(utxos.flatMap((utxo) => utxo.output.amount.map((a) => a.unit)));
    const keyHash = keyHashOf(attendee);
    return events.filter(({ eventId }) =>
      held.has(this.badgePolicyId + badgeName(eventId, keyHash)),
    );
  }

  /** Every seat held by an address, at any event. */
  async listSeatsOf(attendee: string): Promise<Seat[]> {
    return (await this.listAllSeats()).filter((seat) => seat.attendee === attendee);
  }

  /** Ticket money of an event waiting to be settled, largest first. */
  async listRevenue(event: SeatLockEvent): Promise<Revenue[]> {
    return (await this.readVault())
      .flatMap(({ utxo, datum }) =>
        // A reference script makes a UTxO costly to spend. The vault never
        // makes one, so it is someone's nuisance.
        datum.kind === "revenue" && datum.eventId === event.eventId && !hasScript(utxo)
          ? [{ ref: refOf(utxo), eventId: datum.eventId, lovelace: lovelaceOf(utxo), utxo }]
          : [],
      )
      .sort((a, b) => Number(b.lovelace - a.lovelace));
  }

  /** Payouts vesting to the connected wallet's key. */
  async listPayouts(): Promise<Payout[]> {
    const { keyHash } = await this.payer();
    const now = await this.now();
    const utxos = await this.provider.fetchAddressUTxOs(vestingScriptAddress(this.networkId));
    return utxos.flatMap((utxo) => {
      const terms = tryDecode(utxo.output.plutusData, decodeVesting);
      if (terms?.beneficiary.kind !== "key" || terms.beneficiary.hash !== keyHash) return [];
      const locked = lovelaceOf(utxo);
      const remainder = requiredRemainder(terms, now).find((a) => a.policyId === "")?.total ?? 0n;
      const claimable = locked > remainder ? locked - remainder : 0n;
      return [{ ref: refOf(utxo), terms, locked, claimable, utxo }];
    });
  }

  /** Whether an attendee has a badge for an event, among the UTxOs of their address. */
  async hasBadge(eventId: string, attendee: string): Promise<boolean> {
    const unit = this.badgePolicyId + badgeName(eventId, keyHashOf(attendee));
    const utxos = await this.provider.fetchAddressUTxOs(attendee, unit);
    return utxos.some((utxo) => amountOf(utxo, unit) > 0n);
  }

  // ----------------------------------------------------------------- Organizer

  /** Create an event. The wallet becomes its organizer. */
  async createEvent({
    details = {},
    ...input
  }: NewEvent): Promise<{ built: BuiltTx; eventId: string }> {
    const { wallet, keyHash, utxos } = await this.payer();
    const first = utxos[0];
    if (first === undefined) throw new Error("The wallet is empty.");
    const seed: OutRef = { txHash: first.txHash, outputIndex: first.outputIndex };
    const record: EventRecord = {
      beneficiary: { kind: "key", hash: keyHash },
      ...DEFAULT_TERMS,
      ...input,
      seed,
      organizer: keyHash,
      status: "active",
    };
    const problems = [...termsProblems(record), ...detailsProblems(details)];
    if (problems.length > 0) throw new Error(problems.join(" "));

    const nft = eventNftScript(seed);
    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: first }),
        mint.plutus({
          script: nft.script,
          redeemer: { data: mConStr0([]) },
          assets: { [EVENT_TOKEN_NAME]: 1n },
        }),
        output({
          address: this.eventAddress,
          value: { [nft.hash + EVENT_TOKEN_NAME]: 1n },
          datum: inline(eventToData(record)),
        }),
        this.detailsPart(nft.hash, details),
      ],
      { payer: wallet },
    );
    return { built, eventId: nft.hash };
  }

  /** Replace the key that signs check-ins, for example if a scanner is lost. */
  async updateScanner(event: SeatLockEvent, scannerKey: string): Promise<BuiltTx> {
    return this.updateEvent(
      event,
      eventRedeemer.updateScanner(scannerKey),
      { ...event.record, scannerKey },
      await this.currentDetails(event),
    );
  }

  /**
   * Replace what people are told about an event. It re-sets the same scanner
   * key, which is the one change the event script allows that changes nothing.
   *
   * This moves the event's UTxO, so a check-in being sent at the same moment
   * fails and has to be sent again.
   */
  async updateDetails(event: SeatLockEvent, details: EventDetails): Promise<BuiltTx> {
    const { scannerKey } = event.record;
    return this.updateEvent(
      event,
      eventRedeemer.updateScanner(scannerKey),
      event.record,
      details,
    );
  }

  /** Cancel an event before it starts. Every seat can then be refunded. */
  async cancelEvent(event: SeatLockEvent): Promise<BuiltTx> {
    const now = await this.now();
    if (now >= event.record.eventStart) {
      throw new Error("An event cannot be cancelled once it has started.");
    }
    return this.updateEvent(
      event,
      eventRedeemer.cancel(),
      { ...event.record, status: "cancelled" },
      await this.currentDetails(event),
      validity({ until: Math.min(event.record.eventStart, now + TTL_MS) }),
    );
  }

  /**
   * Forfeit no-shows' seats, after check-in closes. Rejected while the protocol
   * is paused.
   */
  async sweep(event: SeatLockEvent, seats: readonly Seat[]): Promise<BuiltTx> {
    checkBatch(seats, "seats");
    const { wallet, keyHash, changeAddress } = await this.payer();
    const { record } = event;
    for (const seat of seats) this.checkSeat(event, seat);
    const total = seatPrice(record);
    const fee = share(total, record.forfeitFeeBps);
    const payouts = seats.map((seat) =>
      record.ticketPrice > 0n
        ? this.revenueOutput(event, seat, total)
        : [
            fee > 0n && this.pay(this.deployment.feeAddress, fee, outRefToData(seat.ref)),
            fee < total && this.pay(changeAddress, total - fee, outRefToData(seat.ref)),
          ],
    );
    return this.builder.build(
      [
        seats.map((seat) => this.spendVault(seat.utxo, vaultRedeemer.sweep())),
        await Promise.all(payouts.flat()),
        referenceInput({ utxo: event.utxo }),
        await this.settingsInput(),
        guard.pubKey({ keyHash }),
        validity({ from: record.claimDeadline + 1 }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Pay out revenue: the platform's fee, and the rest into linear vesting for
   * the beneficiary. Vesting counts from when the revenue could first be
   * settled, so settling late does not delay the payout. Rejected while the
   * protocol is paused.
   */
  async settle(event: SeatLockEvent, revenue: readonly Revenue[]): Promise<BuiltTx> {
    checkBatch(revenue, "revenue");
    const { wallet, keyHash } = await this.payer();
    const { record } = event;
    // The validator compares these times with the transaction's exact start, and
    // a transaction can only start where a slot does.
    const startTime = this.builder.timeAt(
      this.builder.slotAt(record.eventEnd + record.settleDelay, "up"),
    );
    const endTime = startTime + record.vestingDuration;
    const total = revenue.reduce((sum, item) => sum + item.lovelace, 0n);
    const fee = share(total, record.revenueFeeBps);
    const payout = vestingDatumToData({
      beneficiary: record.beneficiary,
      locker: { kind: "key", hash: record.organizer },
      vesting: [{ policyId: "", assetName: "", total: total - fee }],
      startTime,
      endTime,
      recoveryTime: endTime + RECOVERY_DELAY_MS,
    });
    return this.builder.build(
      [
        revenue.map((item) => this.spendVault(item.utxo, vaultRedeemer.settle())),
        fee > 0n && (await this.pay(this.deployment.feeAddress, fee)),
        await this.pay(vestingScriptAddress(this.networkId), total - fee, payout),
        referenceInput({ utxo: event.utxo }),
        await this.settingsInput(),
        guard.pubKey({ keyHash }),
        validity({ from: startTime }),
      ],
      { payer: wallet },
    );
  }

  /** Withdraw what has vested of a payout to the connected wallet. */
  async claimPayout(payout: Payout): Promise<BuiltTx> {
    const { wallet } = await this.payer();
    const validFrom = await this.now();
    if (validFrom <= payout.terms.startTime) throw new Error("Nothing has vested yet.");
    return this.builder.build(
      claimParts({ vestingUtxo: payout.utxo, datum: payout.terms, validFrom }),
      { payer: wallet },
    );
  }

  // ------------------------------------------------------------------ Attendee

  /** Lock a seat for the connected wallet. */
  async register(event: SeatLockEvent): Promise<BuiltTx> {
    const { wallet, changeAddress } = await this.payer();
    const { record } = event;
    if (record.status !== "active") throw new Error("This event was cancelled.");
    if ((await this.now()) >= record.claimDeadline) {
      throw new Error("Check-in for this event has closed.");
    }
    return this.builder.build(
      output({
        address: this.vaultAddress,
        value: { lovelace: seatPrice(record) },
        datum: inline(seatToData(event.eventId, changeAddress)),
      }),
      { payer: wallet },
    );
  }

  /**
   * Check in with a scanner's approval: returns the deposit to the attendee,
   * with a badge if approved. Anyone can submit it and pay the network fee.
   */
  async claim(event: SeatLockEvent, seat: Seat, approval: Approval): Promise<BuiltTx> {
    const { wallet } = await this.payer();
    const { record, eventId } = event;
    this.checkSeat(event, seat);
    const { attendeeKeyHash } = seat;
    if (attendeeKeyHash === null) throw new Error("A script address cannot check in.");
    const subject = { eventId, attendeeKeyHash, seat: seat.ref };
    if (!verifyApproval(record.scannerKey, subject, approval)) {
      throw new Error("This approval was not signed by the event's scanner for this seat.");
    }
    const now = await this.now();
    if (now < record.eventStart) throw new Error("Check-in has not opened yet.");
    if (now >= record.claimDeadline) throw new Error("Check-in has closed.");

    const badge = badgeName(eventId, attendeeKeyHash);
    const value: ValueInput = { lovelace: record.deposit };
    if (approval.mintBadge) value[this.badgePolicyId + badge] = 1n;
    return this.builder.build(
      [
        this.spendVault(seat.utxo, vaultRedeemer.claim(approval)),
        output({ address: seat.attendee, value, datum: inline(outRefToData(seat.ref)) }),
        record.ticketPrice > 0n && this.revenueOutput(event, seat, record.ticketPrice),
        approval.mintBadge &&
          mint.plutus({
            script: this.vault.script,
            redeemer: { data: mConStr0([]) },
            assets: { [badge]: 1n },
          }),
        referenceInput({ utxo: event.utxo }),
        validity({
          from: record.eventStart,
          until: Math.min(record.claimDeadline, now + TTL_MS),
        }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Return seats to their attendees, if the event was cancelled or the seats
   * are malformed. Anyone can submit it; whoever does pays the network fee.
   */
  async refund(event: SeatLockEvent, seats: readonly Seat[]): Promise<BuiltTx> {
    checkBatch(seats, "seats");
    const { wallet } = await this.payer();
    for (const seat of seats) {
      this.checkEvent(event, seat);
      if (event.record.status === "active" && isWellFormed(seat, event.record)) {
        throw new Error(`Seat ${formatOutRef(seat.ref)} cannot be refunded: the event is on.`);
      }
    }
    return this.builder.build(
      [
        seats.map((seat) => [
          this.spendVault(seat.utxo, vaultRedeemer.refund()),
          output({
            address: seat.attendee,
            value: seat.utxo.output.amount,
            datum: inline(outRefToData(seat.ref)),
          }),
        ]),
        referenceInput({ utxo: event.utxo }),
      ],
      { payer: wallet },
    );
  }

  /** Destroy a badge held by the connected wallet. */
  async burnBadge(eventId: string): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    return this.builder.build(
      mint.plutus({
        script: this.vault.script,
        redeemer: { data: mConStr0([]) },
        assets: { [badgeName(eventId, keyHash)]: -1n },
      }),
      { payer: wallet },
    );
  }

  // ------------------------------------------------------------------- Helpers

  private async payer() {
    if (this.wallet === undefined) throw new Error("Connect a wallet first.");
    const { utxos, changeAddress } = await this.builder.readPayer(this.wallet);
    const keyHash = keyHashOf(changeAddress);
    if (!keyHash) throw new Error("The wallet's address has no payment key.");
    return { wallet: this.wallet, utxos, changeAddress, keyHash };
  }

  private async readVault() {
    const utxos = await this.provider.fetchAddressUTxOs(this.vaultAddress);
    return utxos.flatMap((utxo) => {
      const datum = tryDecode(utxo.output.plutusData, (cbor) => decodeVault(cbor, this.networkId));
      return datum ? [{ utxo, datum }] : [];
    });
  }

  private checkEvent(event: SeatLockEvent, seat: Seat): void {
    if (seat.eventId !== event.eventId) {
      throw new Error(`Seat ${formatOutRef(seat.ref)} is for another event.`);
    }
  }

  private checkSeat(event: SeatLockEvent, seat: Seat): void {
    this.checkEvent(event, seat);
    if (event.record.status !== "active") throw new Error("This event was cancelled.");
    if (!isWellFormed(seat, event.record)) {
      throw new Error(
        `Seat ${formatOutRef(seat.ref)} does not hold what the event charges. It can only be refunded.`,
      );
    }
  }

  private spendVault(utxo: UTxO, redeemer: Data): PartEntry {
    return spend.plutus({ utxo, script: this.vault.script, redeemer: { data: redeemer } });
  }

  private async settingsInput(): Promise<PartEntry> {
    const utxo = await findSettingsUtxo(this.provider, this.settings);
    if (utxo === undefined) throw new Error("The protocol's Settings were not found on chain.");
    return referenceInput({ utxo });
  }

  private async updateEvent(
    event: SeatLockEvent,
    redeemer: Data,
    record: EventRecord,
    details: EventDetails,
    ...extra: PartEntry[]
  ): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    const problems = [...termsProblems(record), ...detailsProblems(details)];
    if (problems.length > 0) throw new Error(problems.join(" "));
    return this.builder.build(
      [
        spend.plutus({
          utxo: event.utxo,
          script: this.event.script,
          redeemer: { data: redeemer },
        }),
        output({
          address: this.eventAddress,
          value: event.utxo.output.amount,
          datum: inline(eventToData(record)),
        }),
        guard.pubKey({ keyHash }),
        this.detailsPart(event.eventId, details),
        extra,
      ],
      { payer: wallet },
    );
  }

  private async currentDetails(event: SeatLockEvent): Promise<EventDetails> {
    return (await this.readDetails([event])).get(event.eventId) ?? {};
  }

  private detailsPart(eventId: string, details: EventDetails): PartEntry {
    const value = detailsToMetadata(eventId, details);
    return value !== null && metadata({ metadataLabel: DETAILS_LABEL, value });
  }

  private revenueOutput(event: SeatLockEvent, seat: Seat, lovelace: bigint): PartEntry {
    return output({
      address: this.vaultAddress,
      value: { lovelace },
      datum: inline(revenueToData(event.eventId, seat.ref)),
    });
  }

  /**
   * Pay an address, raised to the minimum ADA an output must hold (a small fee
   * can be below it).
   */
  private async pay(address: string, lovelace: bigint, data?: Data): Promise<PartEntry> {
    const part = (amount: bigint) =>
      output({ address, value: { lovelace: amount }, datum: data === undefined ? undefined : inline(data) });
    const { params } = await this.builder.chain();
    const least = minCoin(part(lovelace), params);
    return part(lovelace > least ? lovelace : least);
  }
}
