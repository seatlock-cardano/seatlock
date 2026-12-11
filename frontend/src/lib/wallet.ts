import type { MeshWallet, TxWallet } from "seatlock-off-chain";

import { getChain, isDevnet, network, networkId } from "./chain";
import { storage } from "./storage";

type Cip30 = {
  name: string;
  icon?: string;
  enable(): Promise<TxWallet & { getNetworkId(): Promise<number> }>;
};

export type WalletChoice = { id: string; name: string; icon?: string };

export type Wallet = {
  id: string;
  api: TxWallet;
  name: string;
  icon?: string;
  address: string;
  keyHash: string;
  lovelace: bigint;
};

const TEST_ID = "seatlock-test";
const installed = (): Record<string, Cip30> =>
  (window as unknown as { cardano?: Record<string, Cip30> }).cardano ?? {};

/** The wallets in this browser, and a test wallet on a devnet. */
export function walletChoices(): WalletChoice[] {
  const seen = new Set<string>();
  const choices: WalletChoice[] = [];
  for (const [id, wallet] of Object.entries(installed())) {
    if (typeof wallet?.enable !== "function" || !wallet.name || seen.has(wallet.name)) continue;
    seen.add(wallet.name); // some wallets register twice
    // An icon is a picture the wallet supplies: take it only as data.
    const icon = wallet.icon?.startsWith("data:image/") ? wallet.icon : undefined;
    choices.push({ id, name: wallet.name, icon });
  }
  if (isDevnet) choices.push({ id: TEST_ID, name: "Test wallet" });
  return choices;
}

export async function connectWallet(id: string): Promise<Wallet> {
  const chain = await getChain();
  const choice = walletChoices().find((c) => c.id === id);
  const name = choice?.name ?? id;
  let api: TxWallet;
  if (id === TEST_ID && isDevnet) {
    api = await testWallet();
  } else {
    const wallet = installed()[id];
    if (wallet === undefined) throw new Error("That wallet is no longer installed.");
    const enabled = await wallet.enable();
    if ((await enabled.getNetworkId()) !== networkId) {
      throw new Error(`${name} is on another network. Switch it to ${network} and try again.`);
    }
    api = enabled;
  }
  return { id, api, name, icon: choice?.icon, ...(await chain.seatlockFor(api).walletIdentity()) };
}

/**
 * A throwaway wallet funded by the devnet's faucet, for trying the app without
 * installing one. Its seed is kept in this browser and is worthless elsewhere.
 */
async function testWallet(): Promise<MeshWallet> {
  const { provider, topUp, sdk } = await getChain();
  const saved = storage.get("test-wallet");
  const words = saved ? saved.split(" ") : (sdk.MeshWallet.brew() as string[]);
  const wallet = new sdk.MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  storage.set("test-wallet", words.join(" "));
  const address = await wallet.getChangeAddress();
  if ((await provider.fetchAddressUTxOs(address)).length < 2) {
    await topUp(address, "10"); // for collateral
    await topUp(address, "1000");
    await sdk.waitForFunds(provider, address, 2);
  }
  return wallet;
}
