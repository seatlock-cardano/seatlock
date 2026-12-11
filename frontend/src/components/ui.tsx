import qrcode from "qrcode-generator";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { useApp } from "../lib/app";
import { explorerUrl, SetupError } from "../lib/chain";
import { explain } from "../lib/errors";
import { shorten } from "../lib/format";
import { walletChoices } from "../lib/wallet";

/** A ticket: the main part, and a stub torn along the dotted line. */
export function Ticket({
  children,
  stub,
  className = "",
}: {
  children: ReactNode;
  stub?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`ticket ${className}`}>
      <div className="ticket-main">{children}</div>
      {stub && <div className="ticket-stub">{stub}</div>}
    </div>
  );
}

export function Check({ size = 24 }: { size?: number }) {
  return (
    <svg className="check" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <circle cx="12" cy="12" r="12" />
      <path d="M6.8 12.4l3.5 3.5 7-7.4" />
    </svg>
  );
}

/** A modal dialog. The browser handles focus and the Escape key. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
    >
      <header>
        <h2>{title}</h2>
        {onClose && (
          <button type="button" className="icon" aria-label="Close" onClick={onClose}>
            ×
          </button>
        )}
      </header>
      {children}
    </dialog>
  );
}

export function WalletDialog() {
  const { choosing, setChoosing, connect, connecting } = useApp();
  const [problem, setProblem] = useState("");
  if (!choosing) return null;
  const choices = walletChoices();
  return (
    <Dialog title="Connect a wallet" onClose={() => setChoosing(false)}>
      {choices.length === 0 && (
        <p>
          No Cardano wallet found in this browser. Install{" "}
          <a href="https://www.lace.io" target="_blank" rel="noreferrer">
            Lace
          </a>{" "}
          or{" "}
          <a href="https://eternl.io" target="_blank" rel="noreferrer">
            Eternl
          </a>
          , then reload this page. On a phone, open this page in your wallet app's browser.
        </p>
      )}
      <ul className="wallets">
        {choices.map((choice) => (
          <li key={choice.id}>
            <button
              type="button"
              disabled={connecting}
              onClick={() => {
                setProblem("");
                connect(choice.id).catch((error) => setProblem(explain(error)));
              }}
            >
              <img src={choice.icon ?? "/seatlock-mark.svg"} alt="" width="32" height="32" />
              {choice.name}
            </button>
          </li>
        ))}
      </ul>
      {connecting && <p role="status">Connecting…</p>}
      {problem && <p className="problem">{problem}</p>}
    </Dialog>
  );
}

const STEPS = [
  ["building", "Preparing the transaction"],
  ["signing", "Waiting for you to sign in your wallet"],
  ["confirming", "Waiting for the network, usually under a minute"],
] as const;

export function TxDialog() {
  const { tx, dismissTx } = useApp();
  if (tx === null) return null;
  const finished = tx.step === "done" || tx.step === "failed";
  const txHash = "txHash" in tx ? tx.txHash : undefined;
  const url = txHash ? explorerUrl(txHash) : null;
  const at = STEPS.findIndex(([step]) => step === tx.step);
  return (
    <Dialog title={tx.title} onClose={finished ? dismissTx : undefined}>
      {tx.step === "failed" && <p className="problem">{tx.problem}</p>}
      {tx.step === "done" && (
        <p className="success">
          <Check size={32} /> Done. It is on the chain.
        </p>
      )}
      {!finished && (
        <ol className="steps" aria-live="polite">
          {STEPS.map(([step, label], index) => (
            <li key={step} className={index < at ? "past" : index === at ? "now" : ""}>
              {label}
            </li>
          ))}
        </ol>
      )}
      {txHash && (
        <p className="quiet">
          Transaction {url ? <a href={url} target="_blank" rel="noreferrer">{shorten(txHash)}</a> : <code>{shorten(txHash)}</code>}
        </p>
      )}
      {finished && (
        <button type="button" className="primary" onClick={dismissTx}>
          Close
        </button>
      )}
    </Dialog>
  );
}

/** What to show while something loads, or if it could not. */
export function Pending({ problem, reload }: { problem?: unknown; reload?: () => void }) {
  if (problem === undefined) {
    return (
      <p className="pending" role="status">
        Reading the chain…
      </p>
    );
  }
  return (
    <div className="notice" role="alert">
      <p>{explain(problem)}</p>
      {reload && !(problem instanceof SetupError) && (
        <button type="button" onClick={reload}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Qr({ text, label }: { text: string; label: string }) {
  const { count, path } = useMemo(() => {
    const code = qrcode(0, "L");
    code.addData(text);
    code.make();
    const count = code.getModuleCount();
    let path = "";
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (code.isDark(row, col)) path += `M${col} ${row}h1v1h-1z`;
      }
    }
    return { count, path };
  }, [text]);
  return (
    <svg
      className="qr"
      viewBox={`-3 -3 ${count + 6} ${count + 6}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect x="-3" y="-3" width="100%" height="100%" fill="#fff" />
      <path d={path} fill="#13151d" />
    </svg>
  );
}

export function Copy({ text, children }: { text: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => prompt("Copy this:", text),
        )
      }
    >
      {copied ? "Copied" : children}
    </button>
  );
}
