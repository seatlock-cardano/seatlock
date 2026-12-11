import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./blueprint.js";
import { eventIdOf, formatOutRef, parseOutRef, vaultScript } from "./scripts.js";
import { settingsRefFor } from "./settings.js";
import { share, termsProblems } from "./terms.js";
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
    expect(eventIdOf(SEED)).toMatch(/^[0-9a-f]{56}$/);
    expect(eventIdOf({ ...SEED, outputIndex: 1 })).not.toBe(eventIdOf(SEED));
  });

  it("bind the vault to its Settings instance and fee address", () => {
    const vault = vaultScript(settings(0), FEE_ADDRESS).hash;
    expect(vaultScript(settings(1), FEE_ADDRESS).hash).not.toBe(vault);
    expect(vaultScript(settings(0), settings(0).address).hash).not.toBe(vault);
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
  };

  it("are accepted when they follow the rules", () => {
    expect(termsProblems(good)).toEqual([]);
  });

  it.each<[string, Partial<EventTerms>]>([
    ["name", { name: "" }],
    ["name", { name: " Meetup" }],
    ["name", { name: "Meet\u202eup" }],
    ["name", { name: "x".repeat(65) }],
    ["name", { name: "☕".repeat(22) }], // 66 bytes
    ["deposit", { deposit: 1_999_999n }],
    ["ticket price", { ticketPrice: 1n }],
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
