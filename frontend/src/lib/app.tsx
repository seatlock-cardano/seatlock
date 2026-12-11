import type { BuiltTx } from "seatlock-off-chain";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { type Chain, getChain } from "./chain";
import { explain } from "./errors";
import { storage } from "./storage";
import { connectWallet, type Wallet } from "./wallet";

/** What a transaction is doing now. */
export type TxState =
  | { step: "building" | "signing" | "confirming"; title: string; txHash?: string }
  | { step: "done"; title: string; txHash: string; done?: string }
  | { step: "failed"; title: string; problem: string };

export type App = {
  wallet: Wallet | null;
  connecting: boolean;
  connect: (id: string) => Promise<void>;
  disconnect: () => void;
  choosing: boolean;
  setChoosing: (choosing: boolean) => void;
  tx: TxState | null;
  dismissTx: () => void;
  /**
   * Build, sign and submit a transaction, showing its progress. Resolves to
   * true once it is confirmed, or false if it failed.
   */
  run: (
    title: string,
    build: (chain: Chain, wallet: Wallet) => Promise<BuiltTx>,
    /** What to say when it is confirmed. Null closes the dialog instead. */
    done?: string | null,
  ) => Promise<boolean>;
  /** Goes up after every confirmed transaction. */
  version: number;
};

const Context = createContext<App | null>(null);

export function useApp(): App {
  const app = use(Context);
  if (app === null) throw new Error("useApp needs an AppProvider");
  return app;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [tx, setTx] = useState<TxState | null>(null);
  const [version, setVersion] = useState(0);
  const busy = useRef(false);

  const connect = useCallback(async (id: string) => {
    setConnecting(true);
    try {
      setWallet(await connectWallet(id));
      storage.set("wallet", id);
      setChoosing(false);
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    storage.remove("wallet");
    setWallet(null);
  }, []);

  // Reconnect to the wallet used last time. Wallets can take a moment to appear.
  useEffect(() => {
    const id = storage.get("wallet");
    if (!id) return;
    const timer = setTimeout(() => connect(id).catch(() => {}), 300);
    return () => clearTimeout(timer);
  }, [connect]);

  const run = useCallback<App["run"]>(
    async (title, build, done) => {
      if (wallet === null) {
        setChoosing(true);
        return false;
      }
      if (busy.current) return false;
      busy.current = true;
      try {
        setTx({ step: "building", title });
        const chain = await getChain();
        const built = await build(chain, wallet);
        setTx({ step: "signing", title });
        await built.sign();
        await built.submit();
        const { txHash } = built;
        setTx({ step: "confirming", title, txHash });
        await chain.waitForTx(txHash);
        setVersion((v) => v + 1);
        setTx(done === null ? null : { step: "done", title, txHash, done });
        // Show the new balance.
        chain
          .seatlockFor(wallet.api)
          .walletIdentity()
          .then(({ lovelace }) => setWallet((w) => (w?.id === wallet.id ? { ...w, lovelace } : w)))
          .catch(() => {});
        return true;
      } catch (error) {
        console.error(error);
        setTx({ step: "failed", title, problem: explain(error) });
        return false;
      } finally {
        busy.current = false;
      }
    },
    [wallet],
  );

  const app = useMemo<App>(
    () => ({
      wallet,
      connecting,
      connect,
      disconnect,
      choosing,
      setChoosing,
      tx,
      dismissTx: () => setTx(null),
      run,
      version,
    }),
    [wallet, connecting, connect, disconnect, choosing, tx, run, version],
  );
  return <Context value={app}>{children}</Context>;
}

export type Loaded<T> = { data?: T; problem?: unknown; reload: () => void };

/** What was last loaded, so a page seen before appears at once. */
const remembered = new Map<string, unknown>();

// How many pages are loading something worth showing, for the progress bar.
let loading = 0;
const loadingListeners = new Set<() => void>();
function changeLoading(by: number) {
  loading += by;
  for (const listener of loadingListeners) listener();
}
export function useIsLoading(): boolean {
  return useSyncExternalStore(
    (listener) => {
      loadingListeners.add(listener);
      return () => loadingListeners.delete(listener);
    },
    () => loading > 0,
  );
}

/**
 * Load from the chain: again when `key` changes, when a transaction confirms,
 * and every 20 seconds while the page is visible.
 */
export function useChain<T>(key: string, load: (chain: Chain) => Promise<T>): Loaded<T> {
  const { version } = useApp();
  const [state, setState] = useState<{ key: string; data?: T; problem?: unknown }>(() => ({
    key,
    data: remembered.get(key) as T | undefined,
  }));
  const [tick, setTick] = useState(0);
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    let current = true;
    // Stay quiet about the checks every 20 seconds.
    const isShown = tick === 0 || !remembered.has(key);
    let counted = isShown;
    if (counted) changeLoading(1);
    const settle = () => {
      if (counted) changeLoading(-1);
      counted = false;
    };
    getChain()
      .then((chain) => latest.current(chain))
      .then(
        (data) => {
          remembered.set(key, data);
          if (current) setState({ key, data });
        },
        // Keep showing what was loaded before if a refresh fails.
        (problem) =>
          current &&
          setState((s) => (s.key === key && s.data !== undefined ? s : { key, problem })),
      )
      .finally(settle);
    return () => {
      settle();
      current = false;
    };
  }, [key, version, tick]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setTick((t) => t + 1);
    }, 20_000);
    return () => clearInterval(timer);
  }, []);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, problem: undefined }));
    setTick((t) => t + 1);
  }, []);
  if (state.key !== key) return { data: remembered.get(key) as T | undefined, reload };
  return { ...state, reload };
}

/** The time, kept up to date every few seconds. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 3000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
