import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  type BuiltTx,
  deserializeAddress,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { newScannerKey, signApproval, signDoorCode } from "./approval.js";
import { hasBundledBlueprint } from "./blueprint.js";
import { createProvider, resolveNetwork, submit, waitForTx, waitUntil } from "./connection.js";
import { type Deployment, type NewEvent, SeatLock } from "./seatlock.js";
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
// A devnet cannot wait 24 hours and 7 days.
const PERIODS = { reviewMs: 20 * SECOND, decisionMs: 30 * SECOND };

describe.runIf(canRun)("SeatLock on a devnet", () => {
  // Through createProvider, which corrects how Mesh pages Yaci's results.
  const provider = createProvider({ kind: "yaci", url: indexerUrl, adminUrl }) as YaciProvider;
  const scanner = newScannerKey();
  let network: NetworkInput;
  let deployment: Deployment;
  let settings: ProtocolSettings;
  let admin: Person;
  let organizer: Person;
  let alice: Person;
  let bob: Person;

  type Person = { wallet: MeshWallet; address: string; keyHash: string; seatlock: SeatLock };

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

  /** Register, and return the seat and the event as it now is. */
  const register = async (
    person: Person,
    getEvent: () => Promise<SeatLockEvent>,
  ): Promise<Seat> => {
    const { txHash } = await send(await person.seatlock.register(await getEvent()));
    const seats = await person.seatlock.listSeats(await getEvent());
    const seat = seats.find((s) => s.ref.txHash === txHash);
    expect(seat, "the seat should be on chain").toBeDefined();
    return seat!;
  };

  const approve = (seat: Seat, secretKey = scanner.secretKey): Approval =>
    signApproval(secretKey, {
      eventId: seat.eventId,
      attendeeKeyHash: seat.attendeeKeyHash!,
      seat: seat.ref,
    });

  /** The code a door screen shows now, stamped a little in the past as the app does. */
  const doorCode = async (eventId: string): Promise<Approval> =>
    signDoorCode(scanner.secretKey, eventId, Math.floor((await now()) / SECOND) * SECOND - 5 * SECOND);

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
    const wallets = [await newWallet(), await newWallet(), await newWallet(), await newWallet()];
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
    const owner = { provider, network, wallet: wallets[0]!, proposeTtlMs: 30 * SECOND };
    const launch = await launchSettings({ ...owner, applyDelay: 0 });
    await send(launch.built);
    deployment = {
      settings: launch.deployment,
      feeAddress: await (await newWallet()).getChangeAddress(),
      periods: PERIODS,
    };
    settings = new ProtocolSettings({ ...owner, deployment: deployment.settings });
    const people = await Promise.all(
      wallets.map(async (wallet) => {
        const address = await wallet.getChangeAddress();
        return {
          wallet,
          address,
          keyHash: deserializeAddress(address).pubKeyHash,
          seatlock: new SeatLock({ provider, network, wallet, deployment }),
        };
      }),
    );
    [admin, organizer, alice, bob] = people as [Person, Person, Person, Person];
  }, 300_000);

  it("runs a free event: one seat each, door codes, confirmation, no-show and pause", async () => {
    const start = (await now()) + 50 * SECOND;
    const getEvent = await create({
      name: "Free meetup",
      deposit: 10n * ADA,
      capacity: 3,
      eventStart: start,
      eventEnd: start + 10 * SECOND,
      claimDeadline: start + 40 * SECOND,
      details: { place: "Kampala" },
    });
    const aliceSeat = await register(alice, getEvent);
    const bobSeat = await register(bob, getEvent);
    // The organizer registers too, and will not come.
    const ownSeat = await register(organizer, getEvent);
    let event = await getEvent();
    expect(event.record.guests).toEqual([organizer.keyHash, bob.keyHash, alice.keyHash]);
    expect((await alice.seatlock.readDetails([event])).get(event.eventId)).toEqual({
      place: "Kampala",
    });

    // One seat per wallet, and no more than the event takes.
    await expect(alice.seatlock.register(event)).rejects.toThrow(/already has a seat/);
    // Even past the list, a wallet holding a seat cannot take another (the
    // chain's own refusal is in the on-chain tests).
    await expect(alice.seatlock.register(forge(event, { guests: [] }))).rejects.toThrow(
      /earlier seat/,
    );
    await expect(admin.seatlock.register(event)).rejects.toThrow(/full/);
    await expectRejected(admin.seatlock.register(forge(event, { capacity: 4 })));
    // A seat must hold what the event charges.
    await expectRejected(admin.seatlock.register(forge(event, { capacity: 4, deposit: 3n * ADA })));

    // Too early to check in.
    await expect(alice.seatlock.claim(event, aliceSeat, approve(aliceSeat))).rejects.toThrow(
      /not opened/,
    );
    await waitUntil(provider, start);

    // Nobody but the scanner can approve, and only the guest can use it.
    const fake = newScannerKey();
    await expect(
      alice.seatlock.claim(event, aliceSeat, approve(aliceSeat, fake.secretKey)),
    ).rejects.toThrow(/door scanner/);
    await expectRejected(
      alice.seatlock.claim(
        forge(event, { scannerKey: fake.publicKey }),
        aliceSeat,
        approve(aliceSeat, fake.secretKey),
      ),
    );
    await expect(bob.seatlock.claim(event, aliceSeat, approve(aliceSeat))).rejects.toThrow(
      /wallet that holds the ticket/,
    );

    // Alice's ticket is scanned; Bob scans the door's code.
    const before = await balance(alice.address);
    await send(await alice.seatlock.claim(event, aliceSeat, approve(aliceSeat)));
    expect((await balance(alice.address)) - before).toBeGreaterThan(9n * ADA); // less the fee
    expect(await alice.seatlock.hasBadge(event.eventId, alice.address)).toBe(true);
    const stale = signDoorCode(scanner.secretKey, event.eventId, (await now()) - 5 * 60 * SECOND);
    await expect(bob.seatlock.claim(event, bobSeat, stale)).rejects.toThrow(/expired/);
    await send(await bob.seatlock.claim(event, bobSeat, await doorCode(event.eventId)));
    expect(await bob.seatlock.hasBadge(event.eventId, bob.address)).toBe(true);
    expect((await bob.seatlock.listAttendance(event)).map((a) => a.guest).sort()).toEqual(
      [alice.keyHash, bob.keyHash].sort(),
    );

    // Nothing reaches the organizer until the event is confirmed, and it cannot
    // be confirmed while guests can still report.
    await waitUntil(provider, event.record.claimDeadline + 2 * SECOND);
    await expect(organizer.seatlock.sweep(event, [ownSeat])).rejects.toThrow(/confirmed/);
    await expectRejected(organizer.seatlock.sweep(forge(event, { status: "confirmed" }), [ownSeat]));
    await expect(bob.seatlock.confirm(event)).rejects.toThrow(/report/);

    await waitUntil(provider, organizer.seatlock.reviewEnd(event.record) + 2 * SECOND);
    await send(await bob.seatlock.confirm(event)); // anyone can
    event = await getEvent();
    expect(event.record.status).toBe("confirmed");
    await expect(organizer.seatlock.cancelEvent(event)).rejects.toThrow(/confirmed/);

    await setPaused(true);
    await expectRejected(organizer.seatlock.sweep(event, [ownSeat]));
    await setPaused(false);
    await expectRejected(alice.seatlock.sweep(event, [ownSeat])); // not the organizer

    await send(await organizer.seatlock.sweep(event, [ownSeat]));
    expect(await organizer.seatlock.listSeats(event)).toEqual([]);
    // 10% of 10 ADA is 1 ADA. The organizer tops it up to the minimum an output holds.
    const fee = await balance(deployment.feeAddress);
    expect(fee).toBeGreaterThanOrEqual(ADA);
    expect(fee).toBeLessThan(2n * ADA);
  }, 600_000);

  it("keeps details with the organizer, and refunds a cancelled event", async () => {
    const start = (await now()) + HOUR;
    const getEvent = await create({
      name: "Cancelled meetup",
      deposit: 10n * ADA,
      eventStart: start,
      eventEnd: start + HOUR,
      claimDeadline: start + HOUR,
      details: { description: "Bring a laptop. ".repeat(10).trim(), place: "Kampala", unlisted: true },
    });
    const detailsOf = async () => {
      const e = await getEvent();
      return (await alice.seatlock.readDetails([e])).get(e.eventId);
    };
    const first = { description: "Bring a laptop. ".repeat(10).trim(), place: "Kampala", unlisted: true };
    expect(await detailsOf()).toEqual(first);
    const aliceSeat = await register(alice, getEvent);
    const bobSeat = await register(bob, getEvent);
    expect(await detailsOf()).toEqual(first); // registering does not touch them

    let event = await getEvent();
    await expect(alice.seatlock.refund(event, [aliceSeat])).rejects.toThrow(/event is on/);
    await expectRejected(alice.seatlock.refund(forge(event, { status: "cancelled" }), [aliceSeat]));

    await expectRejected(bob.seatlock.cancelEvent(event)); // not the organizer
    await expectRejected(bob.seatlock.updateDetails(event, { place: "Elsewhere" }));
    const newKey = newScannerKey().publicKey;
    await send(await organizer.seatlock.updateScanner(event, newKey));
    event = await getEvent();
    expect(event.record.scannerKey).toBe(newKey);
    expect(await detailsOf()).toEqual(first);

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
    expect(await detailsOf()).toEqual(entebbe);

    // A guest can report a problem; the record keeps it.
    await expect(organizer.seatlock.report(event)).rejects.toThrow(/Only a guest/);
    await send(await alice.seatlock.report(event));
    event = await getEvent();
    expect(event.record.reports).toEqual([alice.keyHash]);
    await expect(alice.seatlock.report(event)).rejects.toThrow(/already reported/);

    await send(await organizer.seatlock.cancelEvent(event));
    event = await getEvent();
    expect(event.record.status).toBe("cancelled");
    expect((await detailsOf())?.place).toBe("Entebbe");
    await expect(alice.seatlock.register(event)).rejects.toThrow(/cancelled/);

    const before = await balance(alice.address);
    await send(await bob.seatlock.refund(event, [aliceSeat, bobSeat])); // Bob pays the fee
    expect((await balance(alice.address)) - before).toBe(10n * ADA);
    expect(await alice.seatlock.listSeats(event)).toEqual([]);
  }, 600_000);

  it("runs a paid event the admin approves: report, no-show, settlement and payout", async () => {
    const start = (await now()) + 50 * SECOND;
    const getEvent = await create({
      name: "Paid meetup ☕",
      deposit: 0n,
      ticketPrice: 20n * ADA,
      eventStart: start,
      eventEnd: start + 10 * SECOND,
      claimDeadline: start + 30 * SECOND,
      settleDelay: 5 * SECOND,
      vestingDuration: 60 * SECOND,
    });
    const aliceSeat = await register(alice, getEvent);
    const bobSeat = await register(bob, getEvent);

    await waitUntil(provider, start);
    let event = await getEvent();
    await send(await alice.seatlock.claim(event, aliceSeat, approve(aliceSeat)));
    expect(await alice.seatlock.hasBadge(event.eventId, alice.address)).toBe(true);
    // Bob does not come, and says the event did not happen.
    await send(await bob.seatlock.report(event));

    await waitUntil(provider, organizer.seatlock.reviewEnd(event.record) + 2 * SECOND);
    event = await getEvent();
    await expect(alice.seatlock.confirm(event)).rejects.toThrow(/reported/);
    // Even with enough guests shown, the chain refuses while Bob's report stands.
    await expectRejected(
      alice.seatlock.confirm(forge(event, { reports: [], guests: [alice.keyHash] })),
    );
    await expect(organizer.seatlock.decide(event, true)).rejects.toThrow(/Only the SeatLock admin/);
    const revenue = await organizer.seatlock.listRevenue(event);
    await expect(organizer.seatlock.settle(event, revenue)).rejects.toThrow(/confirmed/);
    await expectRejected(
      organizer.seatlock.settle(forge(event, { status: "confirmed" }), revenue),
    );

    // The admin looks into it and approves.
    await send(await admin.seatlock.decide(event, true));
    event = await getEvent();
    expect(event.record.status).toBe("confirmed");

    await send(await organizer.seatlock.sweep(event, [bobSeat]));
    const paid = await organizer.seatlock.listRevenue(event);
    expect(paid.map((r) => r.lovelace)).toEqual([20n * ADA, 20n * ADA]);
    await expectRejected(bob.seatlock.settle(event, paid)); // not the organizer
    await expectRejected(organizer.seatlock.settle(forge(event, { revenueFeeBps: 0 }), paid));

    const feesBefore = await balance(deployment.feeAddress);
    await send(await organizer.seatlock.settle(event, paid));
    const fee = (await balance(deployment.feeAddress)) - feesBefore;
    // 2% of 40 ADA, raised to the least an output can hold; the organizer adds the rest.
    expect(fee).toBeGreaterThanOrEqual(800_000n);
    expect(fee).toBeLessThan(1_500_000n);
    expect(await organizer.seatlock.listRevenue(event)).toEqual([]);

    let [payout] = await organizer.seatlock.listPayouts();
    expect(payout!.locked).toBe(40n * ADA - 800_000n);
    await waitUntil(provider, payout!.terms.endTime + 2 * SECOND);
    [payout] = await organizer.seatlock.listPayouts();
    const before = await balance(organizer.address);
    await send(await organizer.seatlock.claimPayout(payout!));
    expect((await balance(organizer.address)) - before).toBeGreaterThan(38n * ADA);
  }, 600_000);

  it("refunds everyone, ticket money too, when nobody confirms or the admin rejects", async () => {
    const start = (await now()) + 50 * SECOND;
    const getEvent = await create({
      name: "Vanished host",
      deposit: 0n,
      ticketPrice: 20n * ADA,
      eventStart: start,
      eventEnd: start + 10 * SECOND,
      claimDeadline: start + 30 * SECOND,
    });
    const getRejected = await create({
      name: "Rejected",
      deposit: 5n * ADA,
      eventStart: start + HOUR,
      eventEnd: start + 2 * HOUR,
      claimDeadline: start + 2 * HOUR,
    });
    const aliceSeat = await register(alice, getEvent);
    const bobSeat = await register(bob, getEvent);
    const rejectedSeat = await register(bob, getRejected);

    // The admin can reject an event at any time: everyone is refunded.
    await expect(bob.seatlock.decide(await getRejected(), false)).rejects.toThrow(/admin/);
    await send(await admin.seatlock.decide(await getRejected(), false));
    expect((await getRejected()).record.status).toBe("cancelled");
    await send(await alice.seatlock.refund(await getRejected(), [rejectedSeat]));

    await waitUntil(provider, start);
    let event = await getEvent();
    await send(await alice.seatlock.claim(event, aliceSeat, await doorCode(event.eventId)));
    const [ticket] = await alice.seatlock.listRevenue(event);
    expect(ticket!.attendee).toBe(alice.address);

    // Nobody confirms. Until the admin's time is up, nothing goes back.
    await waitUntil(provider, organizer.seatlock.reviewEnd(event.record) + 2 * SECOND);
    event = await getEvent();
    await expect(bob.seatlock.refund(event, [bobSeat])).rejects.toThrow(/event is on/);
    await expectRejected(
      // Its decision period over: early enough to be past, late enough for a young devnet.
      bob.seatlock.refund(forge(event, { claimDeadline: event.record.claimDeadline - 40 * SECOND }), [
        bobSeat,
      ]),
    );

    await waitUntil(provider, organizer.seatlock.decisionEnd(event.record) + 2 * SECOND);
    await expect(organizer.seatlock.confirm(event)).rejects.toThrow(/too late/);
    await expect(admin.seatlock.decide(event, true)).rejects.toThrow(/too late/);
    const aliceBefore = await balance(alice.address);
    const bobBefore = await balance(bob.address);
    await send(await organizer.seatlock.refund(event, [bobSeat], [ticket!])); // anyone can
    expect((await balance(alice.address)) - aliceBefore).toBe(20n * ADA);
    expect((await balance(bob.address)) - bobBefore).toBe(20n * ADA);
    expect(await organizer.seatlock.listRevenue(event)).toEqual([]);
  }, 600_000);

  it("lets a guest give up their seat a day ahead, saying why, and refunds it", async () => {
    const DAY = 24 * HOUR;
    const start = (await now()) + DAY + HOUR;
    const getEvent = await create({
      name: "Next week's meetup",
      deposit: 10n * ADA,
      eventStart: start,
      eventEnd: start + HOUR,
      claimDeadline: start + HOUR,
    });
    const aliceSeat = await register(alice, getEvent);
    await register(bob, getEvent);
    let event = await getEvent();

    await expect(alice.seatlock.unregister(event, "  ")).rejects.toThrow(/Say why/);
    await expect(organizer.seatlock.unregister(event, "Not mine")).rejects.toThrow(/no seat/);

    const reason = "My flight was moved, sorry! 🙏";
    await send(await alice.seatlock.unregister(event, reason));
    event = await getEvent();
    expect(event.record.guests).toEqual([bob.keyHash]);
    expect(await organizer.seatlock.listLeaving(event)).toEqual([
      expect.objectContaining({ reason }),
    ]);

    // Her seat no longer counts: she gets it all back, and can come back after.
    await expect(alice.seatlock.register(event)).rejects.toThrow(/waiting to be refunded/);
    const before = await balance(alice.address);
    await send(await bob.seatlock.refund(event, [aliceSeat])); // anyone can send it
    expect((await balance(alice.address)) - before).toBe(10n * ADA);
    await register(alice, getEvent);
    expect((await getEvent()).record.guests.sort()).toEqual([alice.keyHash, bob.keyHash].sort());

    // Less than a day before the event, a guest keeps their seat.
    const soon = (await now()) + HOUR;
    const getSoon = await create({
      name: "Tonight's meetup",
      deposit: 10n * ADA,
      eventStart: soon,
      eventEnd: soon + HOUR,
      claimDeadline: soon + HOUR,
    });
    await register(bob, getSoon);
    await expect(bob.seatlock.unregister(await getSoon(), "Changed my mind")).rejects.toThrow(
      /too late/,
    );
    // The chain refuses it too, whatever our own checks say.
    await expectRejected(
      bob.seatlock.unregister(forge(await getSoon(), { eventStart: soon + 2 * DAY }), "Sneaky"),
    );
  }, 600_000);
});
