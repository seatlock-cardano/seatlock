import { bundledBlueprint } from "./blueprint.generated.js";

// The on-chain blueprint, bundled at build time from ../blueprint/plutus.json
// (see scripts/bundle-blueprint.mjs). It may be absent until the on-chain
// component has been built.

/** Plutus language version the validators are compiled to. */
export const LANGUAGE_VERSION = "V3" as const;

/** The fields of a CIP-57 blueprint that this library reads. */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/** The compiled SeatLock validators, before their parameters are applied. */
export type Validators = { event: string; eventNft: string; vault: string };

/** Whether a blueprint was bundled into this build. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

// Aiken titles are "<module>.<validator>.<purpose>".
function compiledCode(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find((v) => v.title.endsWith(`.${suffix}`));
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(`Validator "${suffix}" not found in the blueprint. It has: ${known}`);
  }
  return validator.compiledCode;
}

/** The bundled validators. Throws if none were bundled. */
export function bundledValidators(): Validators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Run `just build` from the project root.",
    );
  }
  return {
    event: compiledCode(bundledBlueprint, "event.spend"),
    eventNft: compiledCode(bundledBlueprint, "event_nft.mint"),
    vault: compiledCode(bundledBlueprint, "vault.spend"),
  };
}
