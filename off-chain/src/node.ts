import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  type BuiltTx,
  customNetwork,
  KoiosProvider,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";

import { type Deployment, SeatLock } from "./seatlock.js";
import { chainTime, ProtocolSettings } from "./settings.js";

// Node-only helpers: configuration from the environment, deployment files, and
// a provider and wallet made from them. A browser imports the package root
// instead, and brings its own wallet.

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

// Demeter's Blockfrost-compatible API, authenticated by the key in the hostname.
const demeterUrl = (network: Network, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

// How this project reaches the chain, decided by environment variables alone.
// The first one set wins:
//
//   • INDEXER_URL: a local devnet (the shared ../.env, see AGENTS.md). Needs no
//     key, and its faucet (YACI_ADMIN_URL) can fund wallets.
//   • BLOCKFROST_API_KEY, KOIOS_API_KEY or DEMETER_API_KEY: a public network.
export type NodeProvider = BlockfrostProvider | KoiosProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; urlOrKey: string }
  | { kind: "koios"; network: Network; token: string };

export type SeatLockEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult =
  | { ok: true; env: SeatLockEnv }
  | { ok: false; missing: string[] };

/**
 * Load configuration from the environment and the given dotenv files: the
 * shared `../.env` for the network and local endpoints, and the gitignored
 * `.env.local` for secrets. Nothing already set is overridden.
 *
 * Needs MNEMONIC, and one of the variables above to reach the chain.
 * CARDANO_NETWORK is preview, preprod or mainnet (default preprod).
 */
export function loadEnv(envFiles = ["../.env", ".env.local", ".env"]): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }
  const read = (key: string) => (process.env[key] ?? "").trim();

  const missing: string[] = [];
  const network = (read("CARDANO_NETWORK") || "preprod") as Network;
  if (!(network in NETWORK_IDS)) {
    missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");
  }

  let provider: ProviderConfig | undefined;
  if (read("INDEXER_URL")) {
    provider = {
      kind: "yaci",
      url: read("INDEXER_URL"),
      adminUrl: read("YACI_ADMIN_URL") || undefined,
    };
  } else if (read("BLOCKFROST_API_KEY")) {
    provider = { kind: "blockfrost", urlOrKey: read("BLOCKFROST_API_KEY") };
  } else if (read("KOIOS_API_KEY")) {
    provider = { kind: "koios", network, token: read("KOIOS_API_KEY") };
  } else if (read("DEMETER_API_KEY")) {
    provider = { kind: "blockfrost", urlOrKey: demeterUrl(network, read("DEMETER_API_KEY")) };
  } else {
    missing.push(
      "BLOCKFROST_API_KEY, KOIOS_API_KEY or DEMETER_API_KEY (or start a local devnet)",
    );
  }

  const mnemonic = read("MNEMONIC");
  if (!mnemonic) missing.push("MNEMONIC");
  if (missing.length > 0 || provider === undefined) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      mnemonic: mnemonic.split(/\s+/),
    },
  };
}

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): NodeProvider {
  switch (config.kind) {
    case "yaci":
      // The second argument wires up the faucet's admin API.
      return config.adminUrl
        ? new YaciProvider(config.url, config.adminUrl)
        : new YaciProvider(config.url);
    case "blockfrost":
      // A URL selects Mesh's custom-endpoint mode; anything else is a project id.
      return new BlockfrostProvider(config.urlOrKey);
    case "koios": {
      const names = { preview: "preview", preprod: "preprod", mainnet: "api" } as const;
      return new KoiosProvider(names[config.network], config.token);
    }
  }
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  env: SeatLockEnv,
  provider: NodeProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;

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

/**
 * Where a network's deployment is saved. It is public chain data, so commit it,
 * except a devnet's: a reset devnet needs a new `just deploy`.
 */
export function deploymentFile(env: SeatLockEnv): string {
  return `deployments/${env.provider.kind === "yaci" ? "devnet" : env.network}.json`;
}

export function loadDeployment(path: string): Deployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as Deployment;
}

export function saveDeployment(deployment: Deployment, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

/** A provider, the network it serves, and a wallet made from MNEMONIC. */
export async function connect(env: SeatLockEnv) {
  // The wallet and the contracts share this provider object on purpose: the
  // wallet's UTxO reads are cached for 10 s, and a submit clears that cache.
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  const network = await resolveNetwork(env, provider);
  return { provider, wallet, network };
}

/** `connect`, plus the contracts of a deployment. */
export async function connectTo(env: SeatLockEnv, deployment: Deployment) {
  const connection = await connect(env);
  return {
    ...connection,
    seatlock: new SeatLock({ ...connection, deployment }),
    settings: new ProtocolSettings({ ...connection, deployment: deployment.settings }),
  };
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
  provider: NodeProvider,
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
  provider: NodeProvider,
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
  provider: NodeProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
