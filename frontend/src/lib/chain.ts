import {
  type ChainConnection,
  connectChain,
  deployments,
  hasBundledBlueprint,
  SeatLock,
  topupOnDevnet,
  type TxWallet,
  waitForTx,
} from "seatlock-off-chain";

export const network = __CHAIN__.network;
export const isDevnet = network === "devnet";
export const networkId = network === "mainnet" ? 1 : 0;

export type Chain = ChainConnection & {
  seatlockFor: (wallet?: TxWallet) => SeatLock;
  waitForTx: (txHash: string) => Promise<void>;
  /** Ask a devnet's faucet for ADA. */
  topUp: (address: string, amount: string) => Promise<boolean>;
};

/** Something the person running the app has to do before it can work. */
export class SetupError extends Error {}

let chain: Promise<Chain> | undefined;

/** Connect once, and share the connection. A failed attempt can be retried. */
export function getChain(): Promise<Chain> {
  chain ??= connect().catch((error) => {
    chain = undefined;
    throw error;
  });
  return chain;
}

async function connect(): Promise<Chain> {
  if (!hasBundledBlueprint()) {
    throw new SetupError("The validators are not built. Run `just build`, then start the app again.");
  }
  const deployment = deployments[network];
  if (deployment === undefined) {
    throw new SetupError(
      isDevnet
        ? "SeatLock is not deployed on this devnet. Run `just -f off-chain/Justfile deploy`, then start the app again."
        : `SeatLock is not deployed on ${network} yet.`,
    );
  }
  const url = `${location.origin}/chain`;
  const connection = await connectChain(
    isDevnet
      ? { kind: "yaci", url: `${url}/`, adminUrl: `${location.origin}/faucet` }
      : __CHAIN__.kind === "koios"
        ? { kind: "koios", url, network: network as Exclude<typeof network, "devnet"> }
        : { kind: "blockfrost", urlOrKey: url, network: network as Exclude<typeof network, "devnet"> },
  );
  const { provider } = connection;
  return {
    ...connection,
    waitForTx: (txHash) => waitForTx(provider, txHash, undefined, 10 * 60_000),
    topUp: (address, amount) => topupOnDevnet(provider, address, amount),
    seatlockFor: (wallet) => new SeatLock({ ...connection, wallet, deployment }),
  };
}

/** Where to see a transaction, or null on a devnet. */
export function explorerUrl(txHash: string): string | null {
  if (isDevnet) return null;
  const host = network === "mainnet" ? "cardanoscan.io" : `${network}.cardanoscan.io`;
  return `https://${host}/transaction/${txHash}`;
}
