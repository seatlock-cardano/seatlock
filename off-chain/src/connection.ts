import {
  BlockfrostProvider,
  type BuiltTx,
  customNetwork,
  KoiosProvider,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";

import { chainTime } from "./settings.js";

// Connecting to the chain, from Node or a browser. No Node-only dependencies.

export const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

export type KnownProvider = BlockfrostProvider | KoiosProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; network: Network; urlOrKey: string }
  | { kind: "koios"; network: Network; token?: string }
  /** A Koios server of your own, such as a proxy that holds the token. */
  | { kind: "koios"; network: Network; url: string };

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): KnownProvider {
  switch (config.kind) {
    case "yaci":
      // The second argument wires up the faucet's admin API.
      return countPagesFromZero(
        config.adminUrl ? new YaciProvider(config.url, config.adminUrl) : new YaciProvider(config.url),
        config.url,
      );
    case "blockfrost":
      // A URL selects Mesh's custom-endpoint mode; anything else is a project id.
      return new BlockfrostProvider(config.urlOrKey);
    case "koios": {
      if ("url" in config) return new KoiosProvider(config.url);
      const names = { preview: "preview", preprod: "preprod", mainnet: "api" } as const;
      // Without a token Mesh sends none, though its types ask for one. Its URL
      // form is no use here: it sends "Bearer undefined", and Koios refuses that.
      return new KoiosProvider(names[config.network], config.token as string);
    }
  }
}

/**
 * Yaci Store counts pages from 0, and Mesh asks it for page 1 first: for an
 * asset with fewer holders than a page, Mesh finds none. Ask from page 0.
 */
function countPagesFromZero(provider: YaciProvider, url: string): YaciProvider {
  const base = url.endsWith("/") ? url : `${url}/`;
  provider.fetchAssetAddresses = async (unit) => {
    const holders: { address: string; quantity: string }[] = [];
    for (let page = 0; page < 100; page++) {
      const response = await fetch(`${base}assets/${unit}/addresses?page=${page}`);
      if (!response.ok) throw new Error(`The indexer answered ${response.status} for ${unit}.`);
      const found = (await response.json()) as { address: string; quantity: string }[];
      if (found.length === 0) break;
      holders.push(...found);
    }
    return holders;
  };
  return provider;
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  config: ProviderConfig,
  provider: KnownProvider,
): Promise<NetworkInput> {
  if (config.kind !== "yaci") return config.network;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/** Submit a signed transaction. If it is refused, the error says why. */
export async function submit(built: BuiltTx): Promise<void> {
  try {
    await built.submit();
  } catch (error) {
    // Mesh keeps the node's own reason in `cause`.
    const cause = error instanceof Error ? error.cause : undefined;
    if (cause === undefined) throw error;
    const reason =
      cause instanceof Error ? cause.message : typeof cause === "string" ? cause : JSON.stringify(cause);
    throw new Error(`${(error as Error).message}\nReason: ${reason}`, { cause: error });
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until a submitted tx is on chain (its outputs are queryable). Indexers
 * return 404 for a not-yet-included tx, so errors are retried. With `address`,
 * also wait until that address lists the tx's outputs: a public indexer can
 * serve a tx before its address index catches up, and the next command would
 * see a stale wallet.
 */
export async function waitForTx(
  provider: KnownProvider,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (
        (await provider.fetchUTxOs(txHash)).length > 0 &&
        (address === undefined ||
          (await provider.fetchAddressUTxOs(address)).some((u) => u.input.txHash === txHash))
      )
        return;
    } catch {
      // not indexed yet
    }
    await wait(2000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/**
 * Wait until the chain (its latest block) reaches `time` (POSIX ms), so a
 * validity range starting there is accepted.
 */
export async function waitUntil(
  provider: KnownProvider,
  time: number,
  timeoutMs = 600_000,
): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

/**
 * On a local Yaci devnet, fund an address from the built-in faucet so a fresh
 * wallet has something to spend. No-op on a public network (use a pre-funded
 * wallet there). Requires YACI_ADMIN_URL to have been published to ../.env by the
 * devnet's `just dev`.
 *
 * `ada` is the amount in **ADA** (Yaci's topup unit), not lovelace.
 */
export async function topupOnDevnet(
  provider: KnownProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}

/** Wait until an address holds at least `count` UTxOs. */
export async function waitForFunds(
  provider: KnownProvider,
  address: string,
  count: number,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await provider.fetchAddressUTxOs(address)).length < count) {
    if (Date.now() > deadline) throw new Error("The funds did not arrive in time");
    await wait(1000);
  }
}

/** A provider and the network it serves. */
export async function connectChain(config: ProviderConfig) {
  const provider = createProvider(config);
  return { provider, network: await resolveNetwork(config, provider) };
}

export type ChainConnection = Awaited<ReturnType<typeof connectChain>>;
