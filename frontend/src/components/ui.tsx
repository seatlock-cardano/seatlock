import qrcode from "qrcode-generator";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { useApp } from "../lib/app";
import { explorerUrl, faucetUrl, isDevnet, networkName, SetupError } from "../lib/chain";
import { explain } from "../lib/errors";
import { adaUnit } from "../lib/format";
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
    <Dialog
      title="Connect your wallet"
      onClose={() => {
        setProblem("");
        setChoosing(false);
      }}
    >
      {choices.length > 0 ? (
        <>
          <p className="quiet">
            {isDevnet
              ? `The test wallet comes with free ${adaUnit}.`
              : "Connecting lets SeatLock see your address. Nothing is spent until you approve it in your wallet."}
          </p>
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
        </>
      ) : (
        <>
          <p>
            A wallet holds your {adaUnit} and your tickets. You need one to reserve a seat or host an
            event, and it takes a few minutes to set up:
          </p>
          <ol className="numbered">
            <li>
              Install{" "}
              <a href="https://www.lace.io" target="_blank" rel="noreferrer">
                Lace
              </a>{" "}
              or{" "}
              <a href="https://eternl.io" target="_blank" rel="noreferrer">
                Eternl
              </a>
              , and create a wallet.
            </li>
            {faucetUrl && (
              <>
                <li>In its settings, choose the {networkName.toLowerCase()}.</li>
                <li>
                  Get{" "}
                  <a href={faucetUrl} target="_blank" rel="noreferrer">
                    free {adaUnit}
                  </a>
                  .
                </li>
              </>
            )}
            <li>Come back and reload this page.</li>
          </ol>
          <p className="quiet">On a phone, open this page in your wallet app’s own browser.</p>
        </>
      )}
      {connecting && (
        <p className="working" role="status">
          <Spinner /> Connecting…
        </p>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

export function TxDialog() {
  const { tx, dismissTx, abandonTx, wallet } = useApp();
  if (tx === null) return null;
  const finished = tx.step === "done" || tx.step === "failed";
  const txHash = "txHash" in tx ? tx.txHash : undefined;
  const url = txHash ? explorerUrl(txHash) : null;
  const steps = [
    ["building", "Preparing", "Checking the event’s rules."],
    [
      "signing",
      `Approve it in ${wallet?.name ?? "your wallet"}`,
      "Your wallet opens a window. Look for it behind this one.",
    ],
    ["confirming", "Confirming on Cardano", "Usually under a minute. Keep this page open."],
  ] as const;
  const at = steps.findIndex(([step]) => step === tx.step);
  // It may still go through: sending it again could pay twice.
  const isUnsure = tx.step === "failed" && txHash !== undefined;
  const title = isUnsure ? "Still waiting for Cardano" : tx.step === "failed" ? "That didn’t work" : tx.step === "done" ? "All done" : tx.title;
  return (
    <Dialog title={title} onClose={finished ? dismissTx : tx.step === "signing" ? abandonTx : undefined}>
      {tx.step === "failed" && (
        <p role="alert">
          {isUnsure
            ? "It was sent, but we couldn’t see it confirmed. It may still go through, so don’t do it again yet. Wait a few minutes, then check My tickets, Hosting, or the transaction below."
            : tx.problem}
        </p>
      )}
      {tx.step === "done" && (
        <p className="success" role="status">
          <Check size={40} /> {tx.done ?? "It is confirmed on Cardano."}
        </p>
      )}
      {!finished && (
        <ol className="steps" aria-live="polite">
          {steps.map(([step, label, hint], index) => (
            <li key={step} className={index < at ? "past" : index === at ? "now" : ""}>
              <span className="marker">
                {index < at ? <Check size={26} /> : index === at ? <Spinner /> : index + 1}
              </span>
              <span>
                <strong>{label}</strong>
                {index === at && <small>{hint}</small>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {tx.step === "signing" && (
        <button type="button" onClick={abandonTx}>
          Stop waiting
        </button>
      )}
      {url && (
        <a className="quiet" href={url} target="_blank" rel="noreferrer">
          See the transaction
        </a>
      )}
      {finished && (
        <button type="button" className="primary" onClick={dismissTx}>
          {tx.step === "done" ? "Done" : "Close"}
        </button>
      )}
    </Dialog>
  );
}

const SHAPES = {
  /** Cards in a grid. */
  cards: () => (
    <div className="cards">
      {[0, 1, 2].map((n) => (
        <div className="card-shape" key={n}>
          <i className="bone cover-bone" />
          <i className="bone" style={{ width: "45%" }} />
          <i className="bone tall" style={{ width: "80%" }} />
          <i className="bone" style={{ width: "60%" }} />
        </div>
      ))}
    </div>
  ),
  /** One page with a side panel. */
  page: () => (
    <div className="page-shape">
      <i className="bone banner-bone" />
      <div className="columns">
        <div className="lines">
          <i className="bone title-bone" />
          <i className="bone" style={{ width: "55%" }} />
          <i className="bone" style={{ width: "90%" }} />
          <i className="bone" style={{ width: "84%" }} />
          <i className="bone" style={{ width: "40%" }} />
        </div>
        <i className="bone panel-bone" />
      </div>
    </div>
  ),
  /** A few wide rows. */
  rows: () => (
    <div className="lines">
      {[0, 1, 2].map((n) => (
        <i className="bone row-bone" key={n} />
      ))}
    </div>
  ),
};

/**
 * What to show while something loads: its shape, so the page does not jump when
 * it arrives. If it could not load, why.
 */
export function Pending({
  problem,
  reload,
  shape = "page",
}: {
  problem?: unknown;
  reload?: () => void;
  shape?: keyof typeof SHAPES;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [problem]);
  if (problem === undefined) {
    return (
      <div role="status" className="loading">
        <span className="hidden">Loading</span>
        <div aria-hidden="true">{SHAPES[shape]()}</div>
        {slow && (
          <p className="quiet">Still loading. Cardano’s public network service can be slow at times.</p>
        )}
      </div>
    );
  }
  const isSetup = problem instanceof SetupError;
  return (
    <div className="notice" role="alert">
      <h3>{isSetup ? "SeatLock isn’t ready here" : "We couldn’t load this"}</h3>
      <p>{explain(problem)}</p>
      {reload && !isSetup && (
        <button type="button" onClick={reload}>
          Try again
        </button>
      )}
    </div>
  );
}

/** Says a list is empty, and what to do about it. */
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <svg viewBox="0 0 84 40" width="84" height="40" aria-hidden="true">
        {[0, 1, 2].map((n) => (
          <rect key={n} x={2 + n * 28} y="4" width="22" height="30" rx="7" />
        ))}
      </svg>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

const ICONS = {
  calendar: "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  pin: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  people: "M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20c0-3.600 2.900-6 6.500-6s6.500 2.400 6.500 6M16 4.300a3.500 3.500 0 0 1 0 6.400M18 14.500c2.100.8 3.500 2.800 3.500 5.500",
  link: "M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700L12 17",
  ticket: "M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM14 6v12",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.500 4.500",
  plus: "M12 5v14M5 12h14",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.500 9.500a2.500 2.500 0 1 1 3.700 2.200c-.8.5-1.200.9-1.200 1.800M12 16.800v.1",
  online: "M4 5h16v11H4zM9 20h6M12 16v4",
  host: "M4 20v-9l8-6 8 6v9zM10 20v-5h4v5",
  lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3",
  eye: "M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
};

export function Icon({ name, size = 20 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg className="icon-line" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Opens the phone's share sheet, or copies the link where there is none. */
export function Share({ title, url }: { title: string; url: string }) {
  if (typeof navigator.share !== "function") return <Copy text={url}>Copy link</Copy>;
  return (
    <button type="button" onClick={() => navigator.share({ title, url }).catch(() => {})}>
      Share
    </button>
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

export function Copy({
  text,
  children,
  className,
}: {
  text: string;
  children: ReactNode;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        Promise.resolve(navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
          () => setCopied(true),
          () => prompt("Copy this:", text),
        )
      }
    >
      {copied ? "Copied" : children}
    </button>
  );
}
