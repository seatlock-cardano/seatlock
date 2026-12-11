import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { config as loadDotenv } from "dotenv";
import { MeshWallet } from "@meshsdk/core";

import { connectChain, type Network, NETWORK_IDS, type ProviderConfig } from "./connection.js";
import { type Deployment, SeatLock } from "./seatlock.js";
import { ProtocolSettings } from "./settings.js";

// Node-only helpers: configuration from the environment, deployment files, and
// a provider and wallet made from them. A browser imports the package root
// instead, and brings its own wallet.

// Demeter's Blockfrost-compatible API, authenticated by the key in the hostname.
const demeterUrl = (network: Network, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

// How this project reaches the chain, decided by environment variables alone.
// The first one set wins:
//
//   • INDEXER_URL: a local devnet (the shared ../.env, see AGENTS.md). Needs no
//     key, and its faucet (YACI_ADMIN_URL) can fund wallets.
//   • BLOCKFROST_API_KEY, KOIOS_API_KEY or DEMETER_API_KEY: a public network.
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
    provider = { kind: "blockfrost", network, urlOrKey: read("BLOCKFROST_API_KEY") };
  } else if (read("KOIOS_API_KEY")) {
    provider = { kind: "koios", network, token: read("KOIOS_API_KEY") };
  } else if (read("DEMETER_API_KEY")) {
    provider = { kind: "blockfrost", network, urlOrKey: demeterUrl(network, read("DEMETER_API_KEY")) };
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
  const { provider, network } = await connectChain(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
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
