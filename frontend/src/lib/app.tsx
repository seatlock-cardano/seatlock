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
import { connectWallet, type Wallet, walletChoices } from "./wallet";

/** What a transaction is doing now. */
export type TxState =
  | { step: "building" | "signing" | "confirming"; title: string; txHash?: string }
  | { step: "done"; title: string; txHash: string; done?: string }
  | { step: "failed"; title: string; problem: string; /** It was sent, so it may still go through. */ txHash?: string };

export type App = {
  wallet: Wallet | null;
  connecting: boolean;
  connect: (id: string) => Promise<void>;
  disconnect: () => void;
  choosing: boolean;
  setChoosing: (choosing: boolean) => void;
  tx: TxState | null;
  dismissTx: () => void;
  /** Give up on a wallet that does not answer. Nothing is sent, even if it signs later. */
  abandonTx: () => void;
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
  const attempt = useRef(0);

  /** The wallet's account and balance now: both can change behind our back. */
  const refresh = useCallback(async (connected: Wallet) => {
    const chain = await getChain();
    const identity = await chain.seatlockFor(connected.api).walletIdentity();
    setWallet((w) =>
      w?.api !== connected.api ||
      (w.address === identity.address && w.lovelace === identity.lovelace)
        ? w
        : { ...w, ...identity },
    );
    return identity;
  }, []);

  // Coming back from the wallet or a faucet.
  useEffect(() => {
    if (wallet === null) return;
    const onFocus = () => {
      if (document.visibilityState === "visible" && !busy.current) refresh(wallet).catch(() => {});
    };
    addEventListener("focus", onFocus);
    return () => removeEventListener("focus", onFocus);
  }, [wallet, refresh]);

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
    let timer: ReturnType<typeof setTimeout>;
    const look = (wait: number) => {
      timer = setTimeout(() => {
        if (walletChoices().some((choice) => choice.id === id)) connect(id).catch(() => {});
        else if (wait < 4000) look(wait * 2);
      }, wait);
    };
    look(300);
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
      const turn = ++attempt.current;
      let sent: string | undefined;
      try {
        setTx({ step: "building", title });
        const chain = await getChain();
        const { keyHash } = await refresh(wallet);
        if (keyHash !== wallet.keyHash) {
          throw new Error("Your wallet switched to another account. Check this page, then try again.");
        }
        const built = await build(chain, wallet);
        setTx({ step: "signing", title });
        await built.sign();
        if (turn !== attempt.current) return false;
        setTx({ step: "confirming", title });
        await built.submit();
        const { txHash } = built;
        sent = txHash;
        setTx({ step: "confirming", title, txHash });
        await chain.waitForTx(txHash);
        setVersion((v) => v + 1);
        setTx(done === null ? null : { step: "done", title, txHash, done });
        // Show the new balance.
        refresh(wallet).catch(() => {});
        return true;
      } catch (error) {
        console.error(error);
        if (turn !== attempt.current) return false;
        setTx({ step: "failed", title, problem: explain(error), txHash: sent });
        return false;
      } finally {
        if (turn === attempt.current) busy.current = false;
      }
    },
    [wallet, refresh],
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
      abandonTx: () => {
        attempt.current++;
        busy.current = false;
        setTx(null);
      },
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
  const loadingSince = useRef(0);

  useEffect(() => {
    let current = true;
    const started = Date.now();
    loadingSince.current = started;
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
          if (!current) return;
          // The network's servers can fall behind, and say for a moment that
          // something seen before is not there. Don't take it off the page.
          if (data === null && remembered.get(key)) return;
          remembered.set(key, data);
          setState({ key, data });
        },
        // Keep showing what was loaded before if a refresh fails.
        (problem) =>
          current &&
          setState((s) => (s.key === key && s.data !== undefined ? s : { key, problem })),
      )
      .finally(() => {
        settle();
        if (loadingSince.current === started) loadingSince.current = 0;
      });
    return () => {
      settle();
      current = false;
    };
  }, [key, version, tick]);

  useEffect(() => {
    const timer = setInterval(() => {
      // A refresh drops the answer to the one before, so leave a slow one time.
      const isLoading = loadingSince.current > Date.now() - 60_000;
      if (document.visibilityState === "visible" && !isLoading) setTick((t) => t + 1);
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
