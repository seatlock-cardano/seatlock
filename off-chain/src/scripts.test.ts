import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { eventIdOf, eventScript, formatOutRef, parseOutRef, vaultScript } from "./scripts.js";
import { settingsRefFor } from "./settings.js";
import {
  attendanceNeeded,
  decisionEnd,
  PUBLIC_PERIODS,
  reviewEnd,
  share,
  termsProblems,
} from "./terms.js";
import type { EventTerms } from "./types.js";

const SEED = { txHash: "00".repeat(32), outputIndex: 0 };
const FEE_ADDRESS = "addr_test1vqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqd9tg5t";
const settings = (outputIndex: number) =>
  settingsRefFor(
    { seedUtxo: { ...SEED, outputIndex }, authKeyHash: "00".repeat(28), applyDelay: 0 },
    0,
  );

describe.runIf(hasBundledBlueprint())("scripts", () => {
  it("give every event its own id", () => {
    const events = eventScript("10".repeat(28), "05".repeat(28), PUBLIC_PERIODS).hash;
    expect(eventIdOf(SEED, events)).toMatch(/^[0-9a-f]{56}$/);
    expect(eventIdOf({ ...SEED, outputIndex: 1 }, events)).not.toBe(eventIdOf(SEED, events));
  });

  it("bind the event script to its vault and admin", () => {
    const events = eventScript("10".repeat(28), "05".repeat(28), PUBLIC_PERIODS).hash;
    expect(eventScript("11".repeat(28), "05".repeat(28), PUBLIC_PERIODS).hash).not.toBe(events);
    expect(eventScript("10".repeat(28), "06".repeat(28), PUBLIC_PERIODS).hash).not.toBe(events);
    const quick = { reviewMs: 60_000, decisionMs: 120_000 };
    expect(eventScript("10".repeat(28), "05".repeat(28), quick).hash).not.toBe(events);
  });

  it("bind the vault to its Settings instance and fee address", () => {
    const vault = vaultScript(settings(0), FEE_ADDRESS, PUBLIC_PERIODS).hash;
    expect(vaultScript(settings(1), FEE_ADDRESS, PUBLIC_PERIODS).hash).not.toBe(vault);
    expect(vaultScript(settings(0), settings(0).address, PUBLIC_PERIODS).hash).not.toBe(vault);
  });
});

it("reads and writes event codes", () => {
  expect(parseOutRef(` ${formatOutRef(SEED)} `)).toEqual(SEED);
  for (const bad of ["", "00", `${SEED.txHash}`, `${SEED.txHash}#`, `${SEED.txHash}#-1`]) {
    expect(() => parseOutRef(bad)).toThrow();
  }
});

it("rounds fees down, as the validators do", () => {
  expect(share(10_000_000n, 1000)).toBe(1_000_000n);
  expect(share(2_000_001n, 333)).toBe(66_600n);
});

describe("an event's terms", () => {
  const good: EventTerms = {
    name: "Cardano Meetup",
    organizer: "01".repeat(28),
    beneficiary: { kind: "key", hash: "01".repeat(28) },
    scannerKey: "03".repeat(32),
    deposit: 2_000_000n,
    ticketPrice: 0n,
    eventStart: 1000,
    eventEnd: 2000,
    claimDeadline: 1500,
    forfeitFeeBps: 1000,
    revenueFeeBps: 200,
    settleDelay: 0,
    vestingDuration: 1,
    capacity: 60,
  };

  it("are accepted when they follow the rules", () => {
    expect(termsProblems(good)).toEqual([]);
    expect(termsProblems({ ...good, deposit: 0n, ticketPrice: 2_000_000n })).toEqual([]);
  });

  it.each<[string, Partial<EventTerms>]>([
    ["name", { name: "" }],
    ["name", { name: " Meetup" }],
    ["name", { name: "Meet\u202eup" }],
    ["name", { name: "x".repeat(65) }],
    ["name", { name: "☕".repeat(22) }], // 66 bytes
    ["deposit", { deposit: 1_999_999n }],
    ["deposit", { deposit: 0n }],
    ["ticket price", { deposit: 0n, ticketPrice: 1n }],
    ["no deposit", { deposit: 2_000_000n, ticketPrice: 2_000_000n }],
    ["guests", { capacity: 0 }],
    ["guests", { capacity: 61 }],
    ["guests", { capacity: 1.5 }],
    ["scanner key", { scannerKey: "" }],
    ["organizer", { organizer: "01" }],
    ["beneficiary", { beneficiary: { kind: "key", hash: "" } }],
    ["end", { eventEnd: 1000 }],
    ["close", { claimDeadline: 1000 }],
    ["times", { eventStart: Number.NaN }],
    ["Fees", { forfeitFeeBps: 10_001 }],
    ["Fees", { revenueFeeBps: -1 }],
    ["delay", { settleDelay: -1 }],
    ["vesting", { vestingDuration: 0 }],
  ])("are refused for a bad %s", (word, change) => {
    expect(termsProblems({ ...good, ...change }).join()).toContain(word);
  });
});

it("needs 60% of the guests, rounded up", () => {
  expect([0, 1, 2, 5, 10, 60].map(attendanceNeeded)).toEqual([0, 1, 2, 3, 6, 36]);
});

it("gives guests 24 hours to report, then the admin 7 days", () => {
  const close = 1_000_000;
  expect(reviewEnd({ claimDeadline: close })).toBe(close + 24 * 3_600_000);
  expect(decisionEnd({ claimDeadline: close })).toBe(close + 8 * 24 * 3_600_000);
});
