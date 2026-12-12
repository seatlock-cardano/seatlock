import { parseArgs } from "node:util";

import { type BuiltTx, deserializeAddress } from "@meshsdk/core";

import { newScannerKey, signApproval, signDoorCode } from "./approval.js";
import { hasBundledBlueprint } from "./blueprint.js";
import {
  type KnownProvider,
  submit,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./connection.js";
import {
  connect,
  connectTo,
  deploymentFile,
  loadDeployment,
  loadEnv,
  saveDeployment,
  type SeatLockEnv,
} from "./node.js";
import { formatOutRef } from "./scripts.js";
import { isWellFormed, MAX_BATCH, type SeatLock } from "./seatlock.js";
import { launchSettings } from "./settings.js";
import { attendanceNeeded } from "./terms.js";
import type { Seat, SeatLockEvent } from "./types.js";

const USAGE = `SeatLock commands:

  status                                  Blueprint, configuration and addresses
  deploy [--fee-address <addr>]           Set up the protocol (defaults to your address)
  pause | unpause                         Emergency pause

Organizer:
  scanner-key                             Make a key pair for the door scanners
  create --name <name> --start <time> --end <time> --deadline <time>
         --scanner <public key> (--deposit <ada> | --price <ada>) [--capacity <n>]
                                          Create an event; prints its id
  events                                  List every event
  event <event>                           Show an event, its guests and seats
  set-scanner <event> <public key>        Replace the scanner key
  cancel <event>                          Cancel an event until it is confirmed
  sweep <event>                           Forfeit no-shows, once confirmed
  settle <event>                          Pay out ticket revenue, into vesting
  payouts                                 Show what is vesting to you
  claim-payout <payout>                   Withdraw what has vested

Anyone:
  confirm <event>                         Confirm an event 60% of guests attended
  refund <event>                          Refund what a cancelled or unconfirmed event holds

Attendee:
  register <event>                        Lock a seat (one per wallet)
  claim <event> <seat> <signature>        Check in with the door's approval
  report <event>                          Report a problem with an event

Door scanner (needs SCANNER_KEY):
  approve <event> <seat>                  Sign a check-in for one seat
  door-code <event>                       Sign a door code for now: <time>:<signature>

Admin:
  decide <event> approve|reject           Decide an event that could not confirm itself

<event> is an event id. <seat> and <payout> look like
<transaction hash>#<output index>.
<time> is ISO 8601, for example 2026-12-13T14:00:00Z.`;

const ada = (lovelace: bigint) => `${Number(lovelace) / 1e6} ADA`;
const time = (ms: number) => new Date(ms).toISOString();

function parseAda(text: string | undefined, name: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text ?? "");
  if (!match) throw new Error(`--${name} must be an amount in ADA, such as 10 or 2.5`);
  return BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

function parseTime(text: string | undefined, name: string): number {
  const ms = Date.parse(text ?? "");
  if (Number.isNaN(ms)) throw new Error(`--${name} must be a time, such as 2026-12-13T14:00:00Z`);
  return ms;
}

function requireEnv(): SeatLockEnv {
  if (!hasBundledBlueprint()) {
    throw new Error("No blueprint bundled. Run `just build` from the project root first.");
  }
  const result = loadEnv();
  if (!result.ok) {
    throw new Error(`Missing configuration: ${result.missing.join(", ")}. See .env.example.`);
  }
  return result.env;
}

async function open() {
  const env = requireEnv();
  const path = deploymentFile(env);
  const deployment = loadDeployment(path);
  if (deployment === null) throw new Error(`Not deployed (${path} not found). Run \`just deploy\`.`);
  const connection = await connectTo(env, deployment);
  return { ...connection, address: await connection.wallet.getChangeAddress() };
}

/** Sign, submit, and wait until the chain and `address` show the result. */
async function send(
  built: BuiltTx,
  { provider, address }: { provider: KnownProvider; address: string },
): Promise<void> {
  await built.sign();
  await submit(built);
  console.log(`Submitted ${built.txHash}; waiting for it to be confirmed...`);
  await waitForTx(provider, built.txHash, address);
}

async function getEvent(seatlock: SeatLock, eventId: string): Promise<SeatLockEvent> {
  const event = await seatlock.getEvent(eventId);
  if (event === null) throw new Error(`No event found with the id "${eventId}".`);
  return event;
}

async function getSeat(seatlock: SeatLock, event: SeatLockEvent, code: string): Promise<Seat> {
  const seat = (await seatlock.listSeats(event)).find((s) => formatOutRef(s.ref) === code);
  if (seat === undefined) throw new Error(`No seat ${code} at this event.`);
  return seat;
}

async function status(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled. Run `just build` from the project root.");
    return;
  }
  const result = loadEnv();
  if (!result.ok) {
    console.log("The validators are built. To submit transactions, set (see .env.example):");
    for (const key of result.missing) console.log(`  - ${key}`);
    return;
  }
  const path = deploymentFile(result.env);
  if (loadDeployment(path) === null) {
    console.log(`Configured, but not deployed (${path} not found). Run \`just deploy\`.`);
    return;
  }
  const { seatlock, settings, address } = await open();
  console.log(`Wallet        ${address}`);
  console.log(`Event script  ${seatlock.eventAddress}`);
  console.log(`Vault script  ${seatlock.vaultAddress}`);
  console.log(`Badge policy  ${seatlock.badgePolicyId}`);
  const { paused, pending } = await settings.read();
  console.log(`Paused        ${paused}`);
  if (pending) {
    console.log(`  pending: ${pending.paused}, from ${time(pending.applyAfter)}`);
  }
}

async function deploy(feeAddress?: string): Promise<void> {
  const env = requireEnv();
  const path = deploymentFile(env);
  if (env.provider.kind !== "yaci" && loadDeployment(path) !== null) {
    throw new Error(`Already deployed (${path}). Delete that file to deploy again.`);
  }
  const connection = await connect(env);
  const address = await connection.wallet.getChangeAddress();
  deserializeAddress(feeAddress ?? address); // reject a bad address before launching
  if (await topupOnDevnet(connection.provider, address, "10000")) {
    console.log("Funded your wallet from the devnet faucet.");
  }
  const { built, deployment } = await launchSettings({ ...connection, applyDelay: 0 });
  await send(built, { provider: connection.provider, address });
  // A devnet cannot wait 24 hours: it gets a minute to report, then two to decide.
  const periods = env.provider.kind === "yaci" ? { reviewMs: 60_000, decisionMs: 120_000 } : undefined;
  saveDeployment({ settings: deployment, feeAddress: feeAddress ?? address, periods }, path);
  console.log(`Deployed. Saved to ${path}.\n`);
  await status();
}

async function setPaused(paused: boolean): Promise<void> {
  const session = await open();
  const { settings, provider } = session;

  // The Settings validator rejects a proposal that changes nothing.
  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    console.log(`Already ${paused ? "paused" : "running"}; nothing to do.`);
    return;
  }
  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
  } else {
    const proposal = await settings.proposePaused(paused);
    await send(proposal.built, session);
    applyAfter = proposal.applyAfter;
  }
  console.log(`Proposed. Waiting until ${time(applyAfter)} to apply it...`);
  await waitUntil(provider, applyAfter);
  await send(await settings.apply(), session);
  console.log(paused ? "Paused." : "Running.");
}

async function showEvent(eventId: string): Promise<void> {
  const { seatlock } = await open();
  const event = await getEvent(seatlock, eventId);
  const { record } = event;
  const seats = await seatlock.listSeats(event);
  const revenue = await seatlock.listRevenue(event);
  console.log(`Event id      ${event.eventId}`);
  console.log(`Name          ${record.name}`);
  console.log(`Status        ${record.status}`);
  console.log(`Deposit       ${ada(record.deposit)}`);
  console.log(`Ticket price  ${ada(record.ticketPrice)}`);
  console.log(`Starts        ${time(record.eventStart)}`);
  console.log(`Ends          ${time(record.eventEnd)}`);
  console.log(`Check-in ends ${time(record.claimDeadline)}`);
  console.log(`Reports until ${time(seatlock.reviewEnd(record))}`);
  console.log(`Confirm by    ${time(seatlock.decisionEnd(record))}`);
  console.log(`Settles from  ${time(record.eventEnd + record.settleDelay)}`);
  console.log(`Vests over    ${record.vestingDuration / 3_600_000} hours`);
  console.log(`Revenue       ${ada(revenue.reduce((sum, r) => sum + r.lovelace, 0n))}`);
  const attended = await seatlock.listAttendance(event);
  console.log(
    `Guests        ${record.guests.length} of ${record.capacity}; ` +
      `${attended.length} hold their badge, ${attendanceNeeded(record.guests.length)} needed`,
  );
  console.log(`Reports       ${record.reports.length}`);
  console.log(`Seats         ${seats.length}`);
  for (const seat of seats) {
    const note = isWellFormed(seat, record) ? "" : "  (wrong amount: refund only)";
    console.log(`  ${formatOutRef(seat.ref)}  ${seat.attendee}${note}`);
  }
}

/** The first batch that fits in a transaction, saying so if there is more. */
function firstBatch<T>(items: readonly T[], name: string): T[] {
  if (items.length > MAX_BATCH) {
    console.log(`Processing ${MAX_BATCH} of ${items.length} ${name}. Run this again for the rest.`);
  }
  return items.slice(0, MAX_BATCH);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "fee-address": { type: "string" },
      name: { type: "string" },
      deposit: { type: "string", default: "0" },
      capacity: { type: "string", default: "60" },
      price: { type: "string", default: "0" },
      start: { type: "string" },
      end: { type: "string" },
      deadline: { type: "string" },
      scanner: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  const [command = "status", ...args] = positionals;
  const arg = (index: number): string => {
    const value = args[index];
    if (value === undefined) throw new Error(`"${command}" needs more arguments.\n\n${USAGE}`);
    return value;
  };
  if (values.help || command === "help") {
    console.log(USAGE);
    return;
  }

  switch (command) {
    case "status":
      return status();
    case "deploy":
      return deploy(values["fee-address"]);
    case "pause":
      return setPaused(true);
    case "unpause":
      return setPaused(false);
    case "events": {
      const { seatlock } = await open();
      const events = await seatlock.listEvents();
      if (events.length === 0) console.log("No events yet.");
      for (const { eventId, record } of events) {
        console.log(`${eventId}  ${time(record.eventStart)}  ${record.status}  ${record.name}`);
      }
      return;
    }
    case "event":
      return showEvent(arg(0));
    case "scanner-key": {
      const key = newScannerKey();
      console.log(`Public key (for \`create --scanner\`):  ${key.publicKey}`);
      console.log(`Secret key (SCANNER_KEY; keep it safe): ${key.secretKey}`);
      return;
    }
    case "create": {
      const terms = {
        name: values.name ?? "",
        deposit: parseAda(values.deposit, "deposit"),
        ticketPrice: parseAda(values.price, "price"),
        eventStart: parseTime(values.start, "start"),
        eventEnd: parseTime(values.end, "end"),
        claimDeadline: parseTime(values.deadline, "deadline"),
        scannerKey: values.scanner ?? "",
        capacity: Number(values.capacity),
      };
      const session = await open();
      const { built, eventId } = await session.seatlock.createEvent(terms);
      await send(built, session);
      console.log(`Event created. Its id, to share with attendees:\n\n  ${eventId}`);
      return;
    }
    case "register": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      const built = await session.seatlock.register(event);
      await send(built, session);
      const seat = (await session.seatlock.listSeats(event)).find(
        (s) => s.ref.txHash === built.txHash,
      );
      console.log(`Registered. Your seat:\n\n  ${seat ? formatOutRef(seat.ref) : built.txHash}`);
      return;
    }
    case "approve": {
      const { seatlock } = await open(); // loads .env.local
      const key = (process.env.SCANNER_KEY ?? "").trim();
      if (!key) throw new Error("Set SCANNER_KEY to the scanner's secret key.");
      const event = await getEvent(seatlock, arg(0));
      const seat = await getSeat(seatlock, event, arg(1));
      if (seat.attendeeKeyHash === null) throw new Error("A script address cannot check in.");
      const subject = {
        eventId: event.eventId,
        attendeeKeyHash: seat.attendeeKeyHash,
        seat: seat.ref,
      };
      console.log(signApproval(key, subject).signature);
      return;
    }
    case "door-code": {
      const { seatlock } = await open(); // loads .env.local
      const key = (process.env.SCANNER_KEY ?? "").trim();
      if (!key) throw new Error("Set SCANNER_KEY to the scanner's secret key.");
      const event = await getEvent(seatlock, arg(0));
      // A little in the past, so that no node sees it as not yet valid.
      const at = Math.floor((await seatlock.now()) / 1000) * 1000 - 30_000;
      console.log(`${at}:${signDoorCode(key, event.eventId, at).signature}`);
      return;
    }
    case "claim": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      const seat = await getSeat(session.seatlock, event, arg(1));
      const door = /^(\d+):([0-9a-f]{128})$/.exec(arg(2));
      const approval = door
        ? { kind: "door" as const, time: Number(door[1]), signature: door[2]! }
        : { kind: "seat" as const, signature: arg(2) };
      await send(await session.seatlock.claim(event, seat, approval), session);
      console.log("Checked in. The deposit and the badge are with the attendee.");
      return;
    }
    case "report": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      await send(await session.seatlock.report(event), session);
      console.log("Reported. The SeatLock admin now decides this event.");
      return;
    }
    case "confirm": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      await send(await session.seatlock.confirm(event), session);
      console.log("Confirmed. The organizer can now be paid.");
      return;
    }
    case "decide": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      const verdict = arg(1);
      if (verdict !== "approve" && verdict !== "reject") {
        throw new Error('Say "approve" or "reject".');
      }
      await send(await session.seatlock.decide(event, verdict === "approve"), session);
      console.log(verdict === "approve" ? "Approved." : "Rejected: everyone can be refunded.");
      return;
    }
    case "set-scanner": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      await send(await session.seatlock.updateScanner(event, arg(1)), session);
      console.log("Scanner key replaced.");
      return;
    }
    case "cancel": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      await send(await session.seatlock.cancelEvent(event), session);
      console.log(`Cancelled. Refund the seats with: refund ${event.eventId}`);
      return;
    }
    case "sweep": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      const seats = (await session.seatlock.listSeats(event)).filter((s) =>
        isWellFormed(s, event.record),
      );
      await send(await session.seatlock.sweep(event, firstBatch(seats, "seats")), session);
      console.log("Swept.");
      return;
    }
    case "refund": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      const refundable = session.seatlock.isRefundable(event.record, await session.seatlock.now());
      const seats = (await session.seatlock.listSeats(event)).filter(
        (s) => refundable || !isWellFormed(s, event.record),
      );
      const revenue = refundable ? await session.seatlock.listRevenue(event) : [];
      const batch = firstBatch([...seats, ...revenue], "seats and ticket payments");
      const chosen = new Set(batch);
      await send(
        await session.seatlock.refund(
          event,
          seats.filter((s) => chosen.has(s)),
          revenue.filter((r) => chosen.has(r)),
        ),
        session,
      );
      console.log("Refunded.");
      return;
    }
    case "settle": {
      const session = await open();
      const event = await getEvent(session.seatlock, arg(0));
      const revenue = await session.seatlock.listRevenue(event);
      const built = await session.seatlock.settle(event, firstBatch(revenue, "ticket payments"));
      await send(built, session);
      console.log("Settled. See the payout with: payouts");
      return;
    }
    case "payouts": {
      const { seatlock } = await open();
      const payouts = await seatlock.listPayouts();
      if (payouts.length === 0) console.log("Nothing is vesting to you.");
      for (const p of payouts) {
        console.log(
          `${formatOutRef(p.ref)}  ${ada(p.claimable)} of ${ada(p.locked)} claimable; ` +
            `all of it from ${time(p.terms.endTime)}`,
        );
      }
      return;
    }
    case "claim-payout": {
      const session = await open();
      const payout = (await session.seatlock.listPayouts()).find(
        (p) => formatOutRef(p.ref) === arg(0),
      );
      if (payout === undefined) throw new Error(`No payout ${arg(0)} is vesting to you.`);
      await send(await session.seatlock.claimPayout(payout), session);
      console.log("Withdrawn.");
      return;
    }
    default:
      throw new Error(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
