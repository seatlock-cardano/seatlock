import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, type NetworkInput, YaciProvider } from "@meshsdk/core";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { newScannerKey, signApproval } from "./approval.js";
import { hasBundledBlueprint } from "./blueprint.js";
import { resolveNetwork, submit, waitForTx, waitUntil } from "./connection.js";
import { type Deployment, isWellFormed, type NewEvent, SeatLock } from "./seatlock.js";
import { launchSettings, ProtocolSettings } from "./settings.js";
import type { Approval, EventRecord, Seat, SeatLockEvent } from "./types.js";

// Whole events on a real local devnet (Yaci DevKit), including attempts to
// cheat. Runs only when INDEXER_URL is set (by the devnet component) and a
// blueprint is bundled; otherwise it skips, so `just test` passes without a
// devnet.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
    throw new Error("Devnet is live but no blueprint is bundled: build on-chain first.");
  });
}

const ADA = 1_000_000n;
const SECOND = 1000;
const HOUR = 3600 * SECOND;

describe.runIf(canRun)("SeatLock on a devnet", () => {
  const provider = new YaciProvider(indexerUrl, adminUrl);
  const scanner = newScannerKey();
  let network: NetworkInput;
  let deployment: Deployment;
  let settings: ProtocolSettings;
  let organizer: Person;
  let alice: Person;
  let bob: Person;

  type Person = { wallet: MeshWallet; address: string; seatlock: SeatLock };

  const newWallet = async () => {
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
    });
    await wallet.init();
    return wallet;
  };

  const balance = async (address: string): Promise<bigint> =>
    (await provider.fetchAddressUTxOs(address))
      .flatMap((u) => u.output.amount)
      .reduce((sum, a) => (a.unit === "lovelace" ? sum + BigInt(a.quantity) : sum), 0n);

  const send = async (built: BuiltTx) => {
    await built.sign();
    await submit(built);
    await waitForTx(provider, built.txHash);
    return built;
  };

  /** The transaction builds far enough to run the validators, and they refuse. */
  const expectRejected = (build: Promise<unknown>) =>
    expect(build).rejects.toMatchObject({ code: "EVALUATION_FAILED" });

  const now = () => organizer.seatlock.now();

  const create = async (input: Omit<NewEvent, "scannerKey">): Promise<() => Promise<SeatLockEvent>> => {
    const { built, eventId } = await organizer.seatlock.createEvent({
      ...input,
      scannerKey: scanner.publicKey,
    });
    await send(built);
    return async () => {
      const event = await organizer.seatlock.getEvent(eventId);
      expect(event, "the event should be on chain").not.toBeNull();
      return event!;
    };
  };

  const register = async (person: Person, event: SeatLockEvent): Promise<Seat> => {
    const { txHash } = await send(await person.seatlock.register(event));
    const seats = await person.seatlock.listSeats(event);
    const seat = seats.find((s) => s.ref.txHash === txHash);
    expect(seat, "the seat should be on chain").toBeDefined();
    return seat!;
  };

  const approve = (seat: Seat, mintBadge = true, secretKey = scanner.secretKey): Approval =>
    signApproval(
      secretKey,
      { eventId: seat.eventId, attendeeKeyHash: seat.attendeeKeyHash!, seat: seat.ref },
      mintBadge,
    );

  /** The event as a cheat's software would show it, to get past our own checks. */
  const forge = (event: SeatLockEvent, change: Partial<EventRecord>): SeatLockEvent => ({
    ...event,
    record: { ...event.record, ...change },
  });

  const setPaused = async (paused: boolean) => {
    const { built, applyAfter } = await settings.proposePaused(paused);
    await send(built);
    await waitUntil(provider, applyAfter);
    await send(await settings.apply());
    expect(await settings.read()).toEqual({ paused, pending: null });
  };

  beforeAll(async () => {
    const wallets = [await newWallet(), await newWallet(), await newWallet()];
    for (const wallet of wallets) {
      // Yaci's amounts are ADA. The first UTxO serves as collateral.
      for (const amount of ["20", "1000", "1000"]) {
        await provider.addressTopup(await wallet.getChangeAddress(), amount);
      }
    }
    for (const wallet of wallets) {
      const address = await wallet.getChangeAddress();
      await vi.waitUntil(async () => (await balance(address)) === 2020n * ADA, {
        timeout: 60_000,
        interval: SECOND,
      });
    }
    network = await resolveNetwork({ kind: "yaci", url: indexerUrl, adminUrl }, provider);
    const admin = { provider, network, wallet: wallets[0]!, proposeTtlMs: 30 * SECOND };
    const launch = await launchSettings({ ...admin, applyDelay: 0 });
    await send(launch.built);
    deployment = {
      settings: launch.deployment,
      feeAddress: await (await newWallet()).getChangeAddress(),
    };
    settings = new ProtocolSettings({ ...admin, deployment: deployment.settings });
    const people = await Promise.all(
      wallets.map(async (wallet) => ({
        wallet,
        address: await wallet.getChangeAddress(),
        seatlock: new SeatLock({ provider, network, wallet, deployment }),
      })),
    );
    [organizer, alice, bob] = people as [Person, Person, Person];
  }, 300_000);

  it("runs a free event: check-in, badge, no-show and pause", async () => {
    const start = (await now()) + 60 * SECOND;
    const event = await (
      await create({
        name: "Free meetup",
        deposit: 10n * ADA,
        eventStart: start,
        eventEnd: start + 10 * SECOND,
        claimDeadline: start + 60 * SECOND,
      })
    )();
    const aliceSeat = await register(alice, event);
    const bobSeat = await register(bob, event);
    expect(await alice.seatlock.listSeatsOf(alice.address)).toHaveLength(1);

    // Too early to check in, or to sweep.
    const early = (await now()) - 2 * SECOND;
    await expect(alice.seatlock.claim(event, aliceSeat, approve(aliceSeat))).rejects.toThrow(
      /not opened/,
    );
    if (early < start) {
      await expectRejected(
        alice.seatlock.claim(forge(event, { eventStart: early }), aliceSeat, approve(aliceSeat)),
      );
    }
    await expectRejected(organizer.seatlock.sweep(forge(event, { claimDeadline: early }), [bobSeat]));

    await waitUntil(provider, start);

    // Nobody but the scanner can approve.
    const fake = newScannerKey();
    const fakeApproval = approve(aliceSeat, true, fake.secretKey);
    await expect(alice.seatlock.claim(event, aliceSeat, fakeApproval)).rejects.toThrow(
      /not signed/,
    );
    await expectRejected(
      alice.seatlock.claim(forge(event, { scannerKey: fake.publicKey }), aliceSeat, fakeApproval),
    );
    // The deposit cannot be kept back from the attendee.
    await expectRejected(
      bob.seatlock.claim(forge(event, { deposit: 10n * ADA }), {
        ...aliceSeat,
        attendee: bob.address,
      }, approve(aliceSeat)),
    );

    const before = await balance(alice.address);
    await send(await bob.seatlock.claim(event, aliceSeat, approve(aliceSeat))); // Bob pays the fee
    expect((await balance(alice.address)) - before).toBe(10n * ADA);
    expect(await alice.seatlock.hasBadge(event.eventId, alice.address)).toBe(true);
    expect((await alice.seatlock.listSeats(event)).map((s) => s.ref)).toEqual([bobSeat.ref]);

    await waitUntil(provider, event.record.claimDeadline + 2 * SECOND);
    await setPaused(true);
    await expectRejected(organizer.seatlock.sweep(event, [bobSeat]));
    await setPaused(false);
    await expectRejected(alice.seatlock.sweep(event, [bobSeat])); // not the organizer

    await send(await organizer.seatlock.sweep(event, [bobSeat]));
    expect(await organizer.seatlock.listSeats(event)).toEqual([]);
    // 10% of 10 ADA is 1 ADA. The organizer tops it up to the minimum an output holds.
    const fee = await balance(deployment.feeAddress);
    expect(fee).toBeGreaterThanOrEqual(ADA);
    expect(fee).toBeLessThan(2n * ADA);
  }, 600_000);

  it("refunds a cancelled event, and seats with the wrong amount", async () => {
    const start = (await now()) + HOUR;
    const getEvent = await create({
      name: "Cancelled meetup",
      deposit: 10n * ADA,
      eventStart: start,
      eventEnd: start + HOUR,
      claimDeadline: start + HOUR,
      details: { description: "Bring a laptop. ".repeat(10).trim(), place: "Kampala", unlisted: true },
    });
    let event = await getEvent();
    const detailsOf = async (e: SeatLockEvent) =>
      (await alice.seatlock.readDetails([e])).get(e.eventId);
    expect(await detailsOf(event)).toEqual({
      description: "Bring a laptop. ".repeat(10).trim(),
      place: "Kampala",
      unlisted: true,
    });
    const aliceSeat = await register(alice, event);
    const bobSeat = await register(bob, event);
    const wrongSeat = await register(alice, forge(event, { deposit: 3n * ADA }));
    expect(isWellFormed(aliceSeat, event.record)).toBe(true);
    expect(isWellFormed(wrongSeat, event.record)).toBe(false);

    // Only the wrong seat can be refunded while the event is on.
    await expect(alice.seatlock.refund(event, [aliceSeat])).rejects.toThrow(/event is on/);
    await expectRejected(alice.seatlock.refund(forge(event, { status: "cancelled" }), [aliceSeat]));
    await send(await bob.seatlock.refund(event, [wrongSeat]));

    await expectRejected(bob.seatlock.cancelEvent(event)); // not the organizer
    const newKey = newScannerKey().publicKey;
    await send(await organizer.seatlock.updateScanner(event, newKey));
    event = await getEvent();
    expect(event.record.scannerKey).toBe(newKey);
    expect((await detailsOf(event))?.place).toBe("Kampala"); // kept

    await expectRejected(bob.seatlock.updateDetails(event, { place: "Elsewhere" }));
    const { record } = event;
    const entebbe = {
      place: "Entebbe",
      city: "Entebbe",
      country: "Uganda",
      // Below zero, and roughly.
      location: { lat: -0.06, lon: 32.46, approximate: true },
      capacity: 5,
    };
    await send(await organizer.seatlock.updateDetails(event, entebbe));
    event = await getEvent();
    expect(event.record).toEqual(record);
    expect(await detailsOf(event)).toEqual(entebbe);

    await send(await organizer.seatlock.cancelEvent(event));
    event = await getEvent();
    expect(event.record.status).toBe("cancelled");
    expect((await detailsOf(event))?.place).toBe("Entebbe");
    expect((await organizer.seatlock.listEvents()).map((e) => e.record.name).sort()).toEqual([
      "Cancelled meetup",
      "Free meetup",
    ]);
    await expect(alice.seatlock.register(event)).rejects.toThrow(/cancelled/);

    const before = await balance(alice.address);
    await send(await bob.seatlock.refund(event, [aliceSeat, bobSeat])); // Bob pays the fee
    expect((await balance(alice.address)) - before).toBe(10n * ADA);
    expect(await alice.seatlock.listSeats(event)).toEqual([]);
  }, 600_000);

  it("runs a paid event: guests, no-show, settlement and vested payout", async () => {
    const start = (await now()) + 60 * SECOND;
    const event = await (
      await create({
        name: "Paid meetup ☕",
        deposit: 5n * ADA,
        ticketPrice: 20n * ADA,
        eventStart: start,
        eventEnd: start + 10 * SECOND,
        claimDeadline: start + 45 * SECOND,
        settleDelay: 5 * SECOND,
        vestingDuration: 90 * SECOND,
      })
    )();
    expect(event.record.name).toBe("Paid meetup ☕");
    const aliceSeat = await register(alice, event);
    const guestSeat = await register(alice, event);
    const bobSeat = await register(bob, event);

    await waitUntil(provider, start);
    await send(await alice.seatlock.claim(event, aliceSeat, approve(aliceSeat)));
    await send(await alice.seatlock.claim(event, guestSeat, approve(guestSeat, false)));
    expect(await alice.seatlock.hasBadge(event.eventId, alice.address)).toBe(true);

    await waitUntil(provider, event.record.claimDeadline + 2 * SECOND);
    await send(await organizer.seatlock.sweep(event, [bobSeat]));

    // Two tickets, and a no-show's deposit and ticket.
    const revenue = await organizer.seatlock.listRevenue(event);
    expect(revenue.map((r) => r.lovelace)).toEqual([25n * ADA, 20n * ADA, 20n * ADA]);

    await expectRejected(bob.seatlock.settle(event, revenue)); // not the organizer
    await expectRejected(organizer.seatlock.settle(forge(event, { revenueFeeBps: 0 }), revenue));
    const stolen = { kind: "key" as const, hash: aliceSeat.attendeeKeyHash! };
    await expectRejected(organizer.seatlock.settle(forge(event, { beneficiary: stolen }), revenue));

    const feesBefore = await balance(deployment.feeAddress);
    await send(await organizer.seatlock.settle(event, revenue));
    const fee = (await balance(deployment.feeAddress)) - feesBefore;
    expect(fee).toBe(1_300_000n); // 2% of 65 ADA
    expect(await organizer.seatlock.listRevenue(event)).toEqual([]);

    let [payout] = await organizer.seatlock.listPayouts();
    expect(payout!.locked).toBe(65n * ADA - fee);
    expect(payout!.terms.endTime - payout!.terms.startTime).toBe(90 * SECOND);
    expect(await alice.seatlock.listPayouts()).toEqual([]);

    await waitUntil(provider, payout!.terms.endTime + 2 * SECOND);
    [payout] = await organizer.seatlock.listPayouts();
    expect(payout!.claimable).toBe(payout!.locked);
    const before = await balance(organizer.address);
    await send(await organizer.seatlock.claimPayout(payout!));
    const received = (await balance(organizer.address)) - before;
    expect(received).toBeGreaterThan(63n * ADA); // less the network fee
    expect(await organizer.seatlock.listPayouts()).toEqual([]);
  }, 600_000);
});
