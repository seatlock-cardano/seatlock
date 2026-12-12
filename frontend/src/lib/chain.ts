import type { ChainConnection, EventDetails, SeatLock, SeatLockEvent, TxWallet } from "seatlock-off-chain";

import { setPeriods } from "./phase";

export const network = __CHAIN__.network;
export const isDevnet = network === "devnet";
export const networkId = network === "mainnet" ? 1 : 0;
export const networkName =
  network === "devnet" ? "Local devnet" : network === "mainnet" ? "Mainnet" : `${network[0]!.toUpperCase()}${network.slice(1)} testnet`;
/** Where to get free test ADA, on networks that have some. */
export const faucetUrl =
  network === "preprod" || network === "preview"
    ? "https://docs.cardano.org/cardano-testnets/tools/faucet"
    : null;

type Sdk = typeof import("seatlock-off-chain");

export type Chain = ChainConnection & {
  sdk: Sdk;
  seatlockFor: (wallet?: TxWallet) => SeatLock;
  /** What organizers say about their events, by event id. */
  readDetails: (events: readonly SeatLockEvent[]) => Promise<Map<string, EventDetails>>;
  waitForTx: (txHash: string) => Promise<void>;
  /** Ask a devnet's faucet for ADA. */
  topUp: (address: string, amount: string) => Promise<boolean>;
};

/** Something the person running the app has to do before it can work. */
export class SetupError extends Error {}

let chain: Promise<Chain> | undefined;

/**
 * Connect once, and share the connection. A failed attempt can be retried. The
 * Cardano library is large, so it loads here, after the page has appeared.
 */
export function getChain(): Promise<Chain> {
  chain ??= connect().catch((error) => {
    chain = undefined;
    throw error;
  });
  return chain;
}

async function connect(): Promise<Chain> {
  const sdk = await import("seatlock-off-chain");
  if (!sdk.hasBundledBlueprint()) {
    throw new SetupError("The validators are not built. Run `just build`, then start the app again.");
  }
  const deployment = sdk.deployments[network];
  if (deployment === undefined) {
    throw new SetupError(
      isDevnet
        ? "SeatLock is not deployed on this devnet. Run `just -f off-chain/Justfile deploy`, then start the app again."
        : `SeatLock is not deployed on ${network} yet.`,
    );
  }
  const url = `${location.origin}/chain`;
  type PublicNetwork = Exclude<typeof network, "devnet">;
  const connection = await sdk.connectChain(
    isDevnet
      ? { kind: "yaci", url: `${url}/`, adminUrl: `${location.origin}/faucet` }
      : __CHAIN__.kind === "koios"
        ? { kind: "koios", url, network: network as PublicNetwork }
        : { kind: "blockfrost", urlOrKey: url, network: network as PublicNetwork },
  );
  const { provider } = connection;
  const seatlockFor = (wallet?: TxWallet) => new sdk.SeatLock({ ...connection, wallet, deployment });
  setPeriods(seatlockFor().periods);

  // Details never change for a given transaction, so ask for each only once.
  // None at all may only mean that the network service hasn't seen them yet.
  const known = new Map<string, EventDetails>();
  // Details live on the event's details UTxO, which only its organizer moves.
  const keyOf = (event: SeatLockEvent) => `${event.eventId}${event.info?.input.txHash}`;
  const readDetails = async (events: readonly SeatLockEvent[]) => {
    const unknown = events.filter((event) => !known.has(keyOf(event)));
    const found = await seatlockFor().readDetails(unknown);
    for (const event of unknown) {
      const details = found.get(event.eventId);
      if (details && Object.keys(details).length > 0) known.set(keyOf(event), details);
    }
    return new Map(events.map((event) => [event.eventId, known.get(keyOf(event)) ?? {}]));
  };
  return {
    ...connection,
    sdk,
    seatlockFor,
    readDetails,
    waitForTx: (txHash) => sdk.waitForTx(provider, txHash, undefined, 10 * 60_000),
    topUp: (address, amount) => sdk.topupOnDevnet(provider, address, amount),
  };
}

/** Where to see a transaction, or null on a devnet. */
export function explorerUrl(txHash: string): string | null {
  if (isDevnet) return null;
  const host = network === "mainnet" ? "cardanoscan.io" : `${network}.cardanoscan.io`;
  return `https://${host}/transaction/${txHash}`;
}
