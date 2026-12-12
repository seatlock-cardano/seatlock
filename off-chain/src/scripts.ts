import { addressToData, vestingScript } from "@contracts-library/meshjs";
import { applyParamsToScript, mConStr0, type PlutusScript, resolveScriptHash } from "@meshsdk/core";

import { bundledValidators, LANGUAGE_VERSION } from "./blueprint.js";
import { outRefToData } from "./data.js";
import type { SettingsRef } from "./settings.js";
import type { Periods } from "./terms.js";
import type { OutRef } from "./types.js";

/** The asset name of every Event NFT: "event", in hex. */
export const EVENT_TOKEN_NAME = "6576656e74";

/** The asset name of every Info NFT, which marks an event's details: "info", in hex. */
export const INFO_TOKEN_NAME = "696e666f";

export type ScriptWithHash = { script: PlutusScript; hash: string };

function withHash(code: string): ScriptWithHash {
  return {
    script: { code, version: LANGUAGE_VERSION },
    hash: resolveScriptHash(code, LANGUAGE_VERSION),
  };
}

/**
 * Holds event records and their details. `vault` is the vault's hash, and
 * `admin` the key hash that decides events that cannot confirm themselves.
 */
export function eventScript(vault: string, admin: string, periods: Periods): ScriptWithHash {
  return withHash(
    applyParamsToScript(bundledValidators().event, [vault, admin, periodsToData(periods)]),
  );
}

function periodsToData({ reviewMs, decisionMs }: Periods) {
  return mConStr0([reviewMs, decisionMs]);
}

/** The policy of one event. Its hash is the event id. */
export function eventNftScript(seed: OutRef, eventScriptHash: string): ScriptWithHash {
  return withHash(
    applyParamsToScript(bundledValidators().eventNft, [eventScriptHash, outRefToData(seed)]),
  );
}

/**
 * The id of the event created by spending `seed`. An event whose record's seed
 * gives its own id is genuine: its NFT is one of a kind, and its terms were
 * checked on chain.
 */
export function eventIdOf(seed: OutRef, eventScriptHash: string): string {
  return eventNftScript(seed, eventScriptHash).hash;
}

/** Holds seats and revenue. Its hash is also the badge policy id. */
export function vaultScript(
  settings: SettingsRef,
  feeAddress: string,
  periods: Periods,
): ScriptWithHash {
  const vesting = vestingScript();
  return withHash(
    applyParamsToScript(bundledValidators().vault, [
      addressToData(feeAddress),
      settings.policyId,
      settings.tokenName,
      resolveScriptHash(vesting.code, vesting.version),
      periodsToData(periods),
    ]),
  );
}

/** An output reference as text, `<transaction hash>#<output index>`. */
export function formatOutRef(ref: OutRef): string {
  return `${ref.txHash}#${ref.outputIndex}`;
}

export function parseOutRef(text: string): OutRef {
  const match = /^([0-9a-f]{64})#(\d{1,5})$/.exec(text.trim());
  if (!match) throw new Error(`"${text}" is not a <transaction hash>#<output index>`);
  return { txHash: match[1]!, outputIndex: Number(match[2]) };
}
