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
  KoiosProvider,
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
  YaciProvider,
} from "@meshsdk/core";

import { badgeName, DOOR_CODE_LIFE_MS, verifyApproval } from "./approval.js";
import {
  decodeEvent,
  decodeInfo,
  decodeVault,
  decodeVesting,
  eventRedeemer,
  eventToData,
  infoToData,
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
  leaveFromMetadata,
  leaveToMetadata,
  reasonProblem,
} from "./details.js";
import {
  EVENT_TOKEN_NAME,
  eventIdOf,
  eventNftScript,
  eventScript,
  formatOutRef,
  INFO_TOKEN_NAME,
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
import {
  attendanceNeeded,
  DEFAULT_TERMS,
  decisionEnd,
  type Periods,
  PUBLIC_PERIODS,
  reviewEnd,
  share,
  termsProblems,
  unregisterEnd,
} from "./terms.js";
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

/** The picture on a badge when the event has none of its own. */
export const DEFAULT_BADGE_IMAGE =
  "https://raw.githubusercontent.com/seatlock-cardano/seatlock/master/brand/png/seatlock-app-icon-512.png";

/** What a badge shows in a wallet. */
export type BadgeLook = { name: string; image: string };

/** How a badge looks: the event's picture if its organizer chose it, else SeatLock's. */
export function badgeLook(event: SeatLockEvent, details: EventDetails): BadgeLook {
  return {
    // A token's name must fit one metadata string; an event's name always does.
    name: event.record.name,
    image: details.badgeImage && details.image ? details.image : DEFAULT_BADGE_IMAGE,
  };
}

/** Text cut into metadata strings, which hold at most 64 bytes each. */
function metadataText(text: string): string | string[] {
  const parts: string[] = [];
  let part = "";
  for (const character of text) {
    if (new TextEncoder().encode(part + character).length > 64) {
      parts.push(part);
      part = "";
    }
    part += character;
  }
  if (part) parts.push(part);
  return parts.length === 1 ? parts[0]! : parts;
}

/** How long after vesting ends the organizer can recover an unclaimed payout. */
const RECOVERY_DELAY_MS = 30 * 24 * 3_600_000;

/**
 * The most seats or revenue UTxOs spent in one transaction, so it stays within
 * the size and execution limits.
 */
export const MAX_BATCH = 8;

/** One SeatLock installation. Public data, safe to commit and to ship to a browser. */
export type Deployment = {
  /**
   * The Settings instance that can pause sweeps and settlements. Its
   * `authKeyHash` is also the admin who decides events that cannot confirm
   * themselves.
   */
  settings: SettingsDeployment;
  /** Receives the platform's fees. */
  feeAddress: string;
  /** How long guests can report, then the admin decide. 24 hours and 7 days if left out. */
  periods?: Periods;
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
 * Whether a seat holds exactly what the event charges, for a guest on its list.
 * Any other seat is not a valid registration: do not count it. It can only be
 * refunded.
 */
export function isWellFormed(seat: Seat, record: EventRecord): boolean {
  return (
    seat.utxo.output.amount.length === 1 &&
    lovelaceOf(seat.utxo) === seatPrice(record) &&
    !hasScript(seat.utxo) &&
    seat.attendeeKeyHash !== null &&
    record.guests.includes(seat.attendeeKeyHash)
  );
}

/**
 * Whether an event's seats and ticket money go back to their attendees at
 * `now`: it was cancelled, or it was not confirmed in time.
 */
export function isRefundable(
  record: EventRecord,
  now: number,
  periods: Periods = PUBLIC_PERIODS,
): boolean {
  return (
    record.status === "cancelled" ||
    (record.status === "active" && now > decisionEnd(record, periods))
  );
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
  /** How long guests can report, then the admin decide. */
  readonly periods: Periods;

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
    this.periods = deployment.periods ?? PUBLIC_PERIODS;
    this.vault = vaultScript(this.settings, deployment.feeAddress, this.periods);
    this.event = eventScript(this.vault.hash, deployment.settings.authKeyHash, this.periods);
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

  /** The admin's key hash: it decides events that cannot confirm themselves. */
  get adminKeyHash(): string {
    return this.deployment.settings.authKeyHash;
  }

  /** The last moment guests of this event can report a problem. */
  reviewEnd(record: EventRecord): number {
    return reviewEnd(record, this.periods);
  }

  /** The last moment this event can be confirmed; then everyone can be refunded. */
  decisionEnd(record: EventRecord): number {
    return decisionEnd(record, this.periods);
  }

  /** Whether this event's money goes back to its attendees at `now`. */
  isRefundable(record: EventRecord, now: number): boolean {
    return isRefundable(record, now, this.periods);
  }

  /** The id of the event created by spending `seed`. */
  eventIdOf(seed: OutRef): string {
    return eventIdOf(seed, this.event.hash);
  }

  /** Find an event by its id, or null. Never returns a forged event. */
  async getEvent(eventId: string): Promise<SeatLockEvent | null> {
    if (!/^[0-9a-f]{56}$/.test(eventId)) return null;
    const [records, infos] = await Promise.all([
      this.provider.fetchAddressUTxOs(this.eventAddress, eventId + EVENT_TOKEN_NAME),
      this.provider.fetchAddressUTxOs(this.eventAddress, eventId + INFO_TOKEN_NAME),
    ]);
    return this.readEvents([...records, ...infos]).find((e) => e.eventId === eventId) ?? null;
  }

  /** Every event, whatever its status. Never returns a forged event. */
  async listEvents(): Promise<SeatLockEvent[]> {
    return this.readEvents(await this.provider.fetchAddressUTxOs(this.eventAddress));
  }

  /** What each event's organizer says about it, by event id. */
  async readDetails(events: readonly SeatLockEvent[]): Promise<Map<string, EventDetails>> {
    const found = await fetchMetadata(
      this.provider,
      events.flatMap((event) => event.info?.input.txHash ?? []),
    );
    return new Map(
      events.map(({ eventId, info }) => [
        eventId,
        info ? detailsFromMetadata(eventId, found.get(info.input.txHash)) : {},
      ]),
    );
  }

  /**
   * The guests who hold their badge for an event: the attendance that confirms
   * it. Each guest's badge is looked up on chain.
   */
  async listAttendance(event: SeatLockEvent): Promise<{ guest: string; utxo: UTxO }[]> {
    const found: { guest: string; utxo: UTxO }[] = [];
    const queue = event.record.guests.slice();
    const work = async () => {
      for (let guest = queue.pop(); guest !== undefined; guest = queue.pop()) {
        const utxo = await this.findBadge(event.eventId, guest);
        if (utxo) found.push({ guest, utxo });
      }
    };
    await Promise.all(Array.from({ length: 4 }, work));
    return found;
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

  /** Ticket money of an event waiting to be settled or refunded, largest first. */
  async listRevenue(event: SeatLockEvent): Promise<Revenue[]> {
    return (await this.readVault())
      .flatMap(({ utxo, datum }) =>
        // A reference script makes a UTxO costly to spend. The vault never
        // makes one, so it is someone's nuisance.
        datum.kind === "revenue" && datum.eventId === event.eventId && !hasScript(utxo)
          ? [
              {
                ref: refOf(utxo),
                eventId: datum.eventId,
                attendee: datum.attendee,
                lovelace: lovelaceOf(utxo),
                utxo,
              },
            ]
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
      guests: [],
      reports: [],
      status: "active",
    };
    const problems = [...termsProblems(record), ...detailsProblems(details)];
    if (problems.length > 0) throw new Error(problems.join(" "));

    const nft = eventNftScript(seed, this.event.hash);
    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: first }),
        mint.plutus({
          script: nft.script,
          redeemer: { data: mConStr0([]) },
          assets: { [EVENT_TOKEN_NAME]: 1n, [INFO_TOKEN_NAME]: 1n },
        }),
        output({
          address: this.eventAddress,
          value: { [nft.hash + EVENT_TOKEN_NAME]: 1n },
          datum: inline(eventToData(record)),
        }),
        output({
          address: this.eventAddress,
          value: { [nft.hash + INFO_TOKEN_NAME]: 1n },
          datum: inline(infoToData(keyHash)),
        }),
        this.detailsPart(nft.hash, details),
      ],
      { payer: wallet },
    );
    return { built, eventId: nft.hash };
  }

  /** Replace the key that signs check-ins, for example if a scanner is lost. */
  async updateScanner(event: SeatLockEvent, scannerKey: string): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    this.checkActive(event);
    const record = { ...event.record, scannerKey };
    const problems = termsProblems(record);
    if (problems.length > 0) throw new Error(problems.join(" "));
    return this.builder.build(
      [
        this.spendRecord(event, eventRedeemer.updateScanner(scannerKey)),
        await this.recordOutput(event, record),
        guard.pubKey({ keyHash }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Replace what people are told about an event. It moves only the event's
   * details UTxO, so it never collides with a registration.
   */
  async updateDetails(event: SeatLockEvent, details: EventDetails): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    const problems = detailsProblems(details);
    if (problems.length > 0) throw new Error(problems.join(" "));
    const { info } = event;
    if (info === null) throw new Error("This event's details were not found on chain.");
    return this.builder.build(
      [
        spend.plutus({
          utxo: info,
          script: this.event.script,
          redeemer: { data: eventRedeemer.updateDetails() },
        }),
        output({
          address: this.eventAddress,
          value: info.output.amount,
          datum: inline(infoToData(event.record.organizer)),
        }),
        guard.pubKey({ keyHash }),
        this.detailsPart(event.eventId, details),
      ],
      { payer: wallet },
    );
  }

  /**
   * Cancel an event, at any time until it is confirmed. Every seat and every
   * ticket payment can then be refunded.
   */
  async cancelEvent(event: SeatLockEvent): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    this.checkActive(event);
    return this.builder.build(
      [
        this.spendRecord(event, eventRedeemer.cancel()),
        await this.recordOutput(event, { ...event.record, status: "cancelled" }),
        guard.pubKey({ keyHash }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Mark an event as held, once the review period is over, if at least 60% of
   * its guests hold their badge and nobody reported a problem. Anyone can send
   * it. The organizer can then be paid.
   */
  async confirm(event: SeatLockEvent): Promise<BuiltTx> {
    const { wallet } = await this.payer();
    const { record } = event;
    this.checkActive(event);
    const now = await this.now();
    if (now <= this.reviewEnd(record)) {
      throw new Error("Guests can still report a problem: try again once the review period ends.");
    }
    if (now > this.decisionEnd(record)) {
      throw new Error("It is too late to confirm this event: its guests can be refunded.");
    }
    if (record.reports.length > 0) {
      throw new Error("A guest reported a problem, so the SeatLock admin decides this event.");
    }
    const needed = attendanceNeeded(record.guests.length);
    const shown = await this.listAttendance(event);
    if (shown.length < needed) {
      throw new Error(
        `Only ${shown.length} of the ${needed} guests needed hold their badge, so the SeatLock admin decides this event.`,
      );
    }
    const references = new Map(
      shown.slice(0, needed).map(({ utxo }) => [formatOutRef(refOf(utxo)), utxo]),
    );
    return this.builder.build(
      [
        this.spendRecord(event, eventRedeemer.confirm()),
        await this.recordOutput(event, { ...record, status: "confirmed" }),
        [...references.values()].map((utxo) => referenceInput({ utxo })),
        validity({
          from: this.reviewEnd(record) + 1,
          until: Math.min(this.decisionEnd(record), now + TTL_MS),
        }),
      ],
      { payer: wallet },
    );
  }

  /**
   * The admin's decision on an event that could not confirm itself: `approve`
   * confirms it (after the review period), anything else cancels it so that
   * everyone is refunded. The wallet must be the admin's.
   */
  async decide(event: SeatLockEvent, approve: boolean): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    const { record } = event;
    if (keyHash !== this.adminKeyHash) throw new Error("Only the SeatLock admin can decide.");
    this.checkActive(event);
    const now = await this.now();
    if (approve && now <= this.reviewEnd(record)) {
      throw new Error("An event can be approved only once the review period ends.");
    }
    if (approve && now > this.decisionEnd(record)) {
      throw new Error("It is too late to approve this event: its guests can be refunded.");
    }
    return this.builder.build(
      [
        this.spendRecord(event, eventRedeemer.decide(approve)),
        await this.recordOutput(event, {
          ...record,
          status: approve ? "confirmed" : "cancelled",
        }),
        guard.pubKey({ keyHash }),
        approve &&
          validity({
            from: this.reviewEnd(record) + 1,
            until: Math.min(this.decisionEnd(record), now + TTL_MS),
          }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Forfeit no-shows' seats, once the event is confirmed. Rejected while the
   * protocol is paused.
   */
  async sweep(event: SeatLockEvent, seats: readonly Seat[]): Promise<BuiltTx> {
    checkBatch(seats, "seats");
    const { wallet, keyHash, changeAddress } = await this.payer();
    const { record } = event;
    if (record.status !== "confirmed") {
      throw new Error("No-shows can be swept only once the event is confirmed.");
    }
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
    if (record.status !== "confirmed") {
      throw new Error("Ticket money can be paid out only once the event is confirmed.");
    }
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

  /**
   * Lock a seat for the connected wallet, and add it to the guest list. One seat
   * per wallet. Two people registering at the same moment: one of them has to
   * send again.
   */
  async register(event: SeatLockEvent): Promise<BuiltTx> {
    const { wallet, changeAddress, keyHash } = await this.payer();
    const { record } = event;
    this.checkActive(event);
    const now = await this.now();
    if (now >= record.claimDeadline) throw new Error("Check-in for this event has closed.");
    if (record.guests.includes(keyHash)) throw new Error("This wallet already has a seat.");
    if (record.guests.length >= record.capacity) throw new Error("This event is full.");
    // A seat given up and not refunded yet would count again: refund it first.
    if ((await this.listSeats(event)).some((seat) => seat.attendeeKeyHash === keyHash)) {
      throw new Error("Your earlier seat at this event is waiting to be refunded. Get it back first.");
    }
    return this.builder.build(
      [
        this.spendRecord(event, eventRedeemer.register(keyHash)),
        await this.recordOutput(event, { ...record, guests: [keyHash, ...record.guests] }),
        output({
          address: this.vaultAddress,
          value: { lovelace: seatPrice(record) },
          datum: inline(seatToData(event.eventId, changeAddress)),
        }),
        guard.pubKey({ keyHash }),
        validity({ until: Math.min(record.claimDeadline, now + TTL_MS) }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Give up your seat, at least 24 hours before the event, saying why. The
   * reason is public for good. The seat is then refunded in full with
   * `refund`: anyone can send that.
   */
  async unregister(event: SeatLockEvent, reason: string): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    const { record } = event;
    this.checkActive(event);
    if (!record.guests.includes(keyHash)) throw new Error("This wallet has no seat at this event.");
    const problem = reasonProblem(reason);
    if (problem) throw new Error(problem);
    const until = unregisterEnd(record);
    const now = await this.now();
    if (now >= until) {
      throw new Error("It is too late to give up your seat: that closes 24 hours before the event.");
    }
    const drop = (keys: string[]) => keys.filter((key) => key !== keyHash);
    return this.builder.build(
      [
        this.spendRecord(event, eventRedeemer.unregister(keyHash)),
        await this.recordOutput(event, {
          ...record,
          guests: drop(record.guests),
          reports: drop(record.reports),
        }),
        guard.pubKey({ keyHash }),
        // The validator wants the range to end before the notice; `until` is exclusive.
        validity({ until: Math.min(until - 1, now + TTL_MS) }),
        metadata({ metadataLabel: DETAILS_LABEL, value: leaveToMetadata(event.eventId, reason) }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Why guests gave up their seats, newest first, from the latest
   * transactions at the event script. Public: each guest wrote theirs knowing it.
   */
  async listLeaving(event: SeatLockEvent, latest = 200): Promise<{ txHash: string; reason: string }[]> {
    const hashes = await recentTxs(this.provider, this.eventAddress, latest);
    const found = await fetchMetadata(this.provider, hashes);
    return hashes.flatMap((txHash) => {
      const reason = leaveFromMetadata(event.eventId, found.get(txHash));
      return reason ? [{ txHash, reason }] : [];
    });
  }

  /**
   * Tell the SeatLock admin something went wrong, as a guest, until 24 hours
   * after check-in closes. The organizer is then paid only if the admin
   * approves.
   */
  async report(event: SeatLockEvent): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    const { record } = event;
    this.checkActive(event);
    if (!record.guests.includes(keyHash)) throw new Error("Only a guest can report a problem.");
    if (record.reports.includes(keyHash)) throw new Error("You already reported this event.");
    const now = await this.now();
    if (now >= this.reviewEnd(record)) throw new Error("It is too late to report a problem.");
    return this.builder.build(
      [
        this.spendRecord(event, eventRedeemer.report(keyHash)),
        await this.recordOutput(event, { ...record, reports: [keyHash, ...record.reports] }),
        guard.pubKey({ keyHash }),
        validity({ until: Math.min(this.reviewEnd(record), now + TTL_MS) }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Check in with the door's approval: returns the deposit to the attendee,
   * with their badge, which proves they came. The attendee's own wallet must
   * send it.
   */
  async claim(
    event: SeatLockEvent,
    seat: Seat,
    approval: Approval,
    look?: BadgeLook,
  ): Promise<BuiltTx> {
    const { wallet, keyHash } = await this.payer();
    const { record, eventId } = event;
    this.checkSeat(event, seat);
    const { attendeeKeyHash } = seat;
    if (attendeeKeyHash === null) throw new Error("A script address cannot check in.");
    if (attendeeKeyHash !== keyHash) {
      throw new Error("Check in with the wallet that holds the ticket.");
    }
    const subject = { eventId, attendeeKeyHash, seat: seat.ref };
    if (!verifyApproval(record.scannerKey, subject, approval)) {
      throw new Error("This code was not made by the event's door scanner.");
    }
    const now = await this.now();
    if (now < record.eventStart) throw new Error("Check-in has not opened yet.");
    if (now >= record.claimDeadline) throw new Error("Check-in has closed.");
    let window = { from: record.eventStart, until: Math.min(record.claimDeadline, now + TTL_MS) };
    if (approval.kind === "door") {
      const until = Math.min(record.claimDeadline, approval.time + DOOR_CODE_LIFE_MS);
      if (now >= until) throw new Error("This door code has expired. Scan the door again.");
      window = { from: Math.max(approval.time, record.eventStart), until };
    }

    const badge = badgeName(eventId, attendeeKeyHash);
    const { params } = await this.builder.chain();
    const toAttendee = (lovelace: bigint) =>
      output({
        address: seat.attendee,
        value: { lovelace, [this.badgePolicyId + badge]: 1n },
        datum: inline(outRefToData(seat.ref)),
      });
    // A paid event has no deposit: the badge still needs ADA to travel with.
    const least = minCoin(toAttendee(1_000_000n), params);
    return this.builder.build(
      [
        this.spendVault(seat.utxo, vaultRedeemer.claim(approval)),
        toAttendee(record.deposit > least ? record.deposit : least),
        record.ticketPrice > 0n && this.revenueOutput(event, seat, record.ticketPrice),
        mint.plutus({
          script: this.vault.script,
          redeemer: { data: mConStr0([]) },
          assets: { [badge]: 1n },
        }),
        referenceInput({ utxo: event.utxo }),
        guard.pubKey({ keyHash }),
        validity(window),
        // How wallets show the badge (CIP-25, version 2).
        metadata({
          metadataLabel: 721,
          value: {
            [this.badgePolicyId]: {
              [badge]: {
                name: (look ?? badgeLook(event, {})).name.slice(0, 64),
                image: metadataText((look ?? badgeLook(event, {})).image),
                description: metadataText(`Attended ${record.name}. Proof of attendance by SeatLock.`),
              },
            },
            version: 2,
          },
        }),
      ],
      { payer: wallet },
    );
  }

  /**
   * Return seats and ticket money to their attendees: if the event was
   * cancelled or never confirmed in time, or a seat is malformed. Anyone can
   * submit it; whoever does pays the network fee.
   */
  async refund(
    event: SeatLockEvent,
    seats: readonly Seat[],
    revenue: readonly Revenue[] = [],
  ): Promise<BuiltTx> {
    checkBatch([...seats, ...revenue], "seats or ticket payments");
    const { wallet } = await this.payer();
    const { record } = event;
    const now = await this.now();
    const refundable = this.isRefundable(record, now);
    for (const seat of seats) {
      this.checkEvent(event, seat);
      if (!refundable && isWellFormed(seat, record)) {
        throw new Error(`Seat ${formatOutRef(seat.ref)} cannot be refunded: the event is on.`);
      }
    }
    for (const item of revenue) {
      if (item.eventId !== event.eventId || !refundable) {
        throw new Error(`Ticket payment ${formatOutRef(item.ref)} cannot be refunded.`);
      }
    }
    const back = (utxo: UTxO, attendee: string) => [
      this.spendVault(utxo, vaultRedeemer.refund()),
      output({
        address: attendee,
        value: utxo.output.amount,
        datum: inline(outRefToData(refOf(utxo))),
      }),
    ];
    return this.builder.build(
      [
        seats.map((seat) => back(seat.utxo, seat.attendee)),
        revenue.map((item) => back(item.utxo, item.attendee)),
        referenceInput({ utxo: event.utxo }),
        // Not confirmed in time: the validator reads the time.
        record.status === "active" && refundable && validity({ from: this.decisionEnd(record) + 1 }),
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

  private checkActive(event: SeatLockEvent): void {
    if (event.record.status === "cancelled") throw new Error("This event was cancelled.");
    if (event.record.status === "confirmed") throw new Error("This event is already confirmed.");
  }

  private checkSeat(event: SeatLockEvent, seat: Seat): void {
    this.checkEvent(event, seat);
    if (event.record.status === "cancelled") throw new Error("This event was cancelled.");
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

  /**
   * The events among the UTxOs at the event script, each with its details UTxO.
   * Anyone can send a forged record there, with a token of their own in place
   * of the NFT. A genuine one holds the NFT that its seed gives.
   */
  private readEvents(utxos: readonly UTxO[]): SeatLockEvent[] {
    const infos = new Map<string, UTxO>();
    for (const utxo of utxos) {
      for (const { unit } of utxo.output.amount) {
        if (unit.length === 56 + INFO_TOKEN_NAME.length && unit.endsWith(INFO_TOKEN_NAME)) {
          if (tryDecode(utxo.output.plutusData, decodeInfo) !== null) {
            infos.set(unit.slice(0, 56), utxo);
          }
        }
      }
    }
    return utxos.flatMap((utxo) => {
      const record = tryDecode(utxo.output.plutusData, decodeEvent);
      if (record === null) return [];
      const eventId = this.eventIdOf(record.seed);
      if (amountOf(utxo, eventId + EVENT_TOKEN_NAME) !== 1n) return [];
      return [{ eventId, record, utxo, info: infos.get(eventId) ?? null }];
    });
  }

  /** Where a guest's badge for an event is, or undefined. */
  private async findBadge(eventId: string, guest: string): Promise<UTxO | undefined> {
    const unit = this.badgePolicyId + badgeName(eventId, guest);
    const holders = await this.provider.fetchAssetAddresses(unit);
    for (const { address } of holders) {
      const utxos = await this.provider.fetchAddressUTxOs(address, unit);
      const utxo = utxos.find((u) => amountOf(u, unit) > 0n);
      if (utxo) return utxo;
    }
    return undefined;
  }

  private spendRecord(event: SeatLockEvent, redeemer: Data): PartEntry {
    return spend.plutus({ utxo: event.utxo, script: this.event.script, redeemer: { data: redeemer } });
  }

  /**
   * The event's record, back at the event script with a new datum. A longer
   * guest list needs more ADA to sit there: the sender adds it.
   */
  private async recordOutput(event: SeatLockEvent, record: EventRecord): Promise<PartEntry> {
    const value: Record<string, bigint> = {};
    for (const { unit, quantity } of event.utxo.output.amount) {
      value[unit] = (value[unit] ?? 0n) + BigInt(quantity);
    }
    const part = (lovelace: bigint) =>
      output({
        address: this.eventAddress,
        value: { ...value, lovelace },
        datum: inline(eventToData(record)),
      });
    const { params } = await this.builder.chain();
    const have = value.lovelace ?? 0n;
    const least = minCoin(part(have), params);
    return part(have > least ? have : least);
  }

  private detailsPart(eventId: string, details: EventDetails): PartEntry {
    const value = detailsToMetadata(eventId, details);
    return value !== null && metadata({ metadataLabel: DETAILS_LABEL, value });
  }

  private revenueOutput(event: SeatLockEvent, seat: Seat, lovelace: bigint): PartEntry {
    return output({
      address: this.vaultAddress,
      value: { lovelace },
      datum: inline(revenueToData(event.eventId, seat.ref, seat.attendee)),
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

/** The hashes of an address's latest transactions, newest first. */
async function recentTxs(provider: ChainProvider, address: string, count: number): Promise<string[]> {
  if (provider instanceof KoiosProvider) {
    const rows = await provider.post(`address_txs?order=block_height.desc&limit=${count}`, {
      _addresses: [address],
    });
    return Array.isArray(rows) ? rows.map((row: { tx_hash: string }) => row.tx_hash) : [];
  }
  // Blockfrost counts pages from 1; Yaci Store, which speaks its language, from 0.
  const page = provider instanceof YaciProvider ? 0 : 1;
  const rows = await provider.get(
    `addresses/${address}/transactions?page=${page}&count=${Math.min(count, 100)}&order=desc`,
  );
  return Array.isArray(rows) ? rows.map((row: { tx_hash: string }) => row.tx_hash) : [];
}
