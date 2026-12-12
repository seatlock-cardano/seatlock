import { useEffect, useRef, useState } from "react";

import { useApp, useIsLoading } from "../lib/app";
import { faucetUrl, network, networkName } from "../lib/chain";
import { ada, adaUnit, shorten } from "../lib/format";
import { href, type Route } from "../lib/routes";
import { Copy, Icon } from "./ui";

const LINKS = [
  { page: "home", to: href.home, label: "Events", icon: "search" },
  { page: "tickets", to: href.tickets, label: "My tickets", icon: "ticket" },
  { page: "hosting", to: href.hosting, label: "Hosting", icon: "host" },
  { page: "how", to: href.how, label: "How it works", icon: "help" },
] as const;

function isCurrent(link: Route["page"], page: Route["page"]): boolean {
  if (link === "home") return page === "home" || page === "event";
  if (link === "hosting") return page === "hosting" || page === "manage" || page === "create";
  return link === page;
}

function Links({ page }: { page: Route["page"] }) {
  return LINKS.map((item) => (
    <a
      key={item.page}
      href={item.to}
      aria-current={isCurrent(item.page, page) ? "page" : undefined}
    >
      <Icon name={item.icon} size={22} />
      {item.label}
    </a>
  ));
}

export function Header({ page }: { page: Route["page"] }) {
  const { wallet, connecting, setChoosing } = useApp();
  const isLoading = useIsLoading();
  return (
    <>
      <a
        className="skip"
        href="#content"
        onClick={(click) => {
          click.preventDefault();
          document.querySelector<HTMLElement>("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="top">
        <a className="logo" href={href.home}>
          <img src="/seatlock-lockup.svg" alt="SeatLock" width="134" height="38" />
        </a>
        <nav className="links" aria-label="Main">
          <Links page={page} />
        </nav>
        {network !== "mainnet" && (
          <span className="network" title="Test network: no real money is involved">
            {networkName}
          </span>
        )}
        <a className="button host-button" href={href.create}>
          <Icon name="plus" size={18} /> Create event
        </a>
        {wallet ? (
          <WalletMenu />
        ) : (
          <button
            type="button"
            className="primary connect"
            disabled={connecting}
            onClick={() => setChoosing(true)}
          >
            {connecting ? "Connecting…" : "Connect wallet"}
          </button>
        )}
        {isLoading && <div className="progress" aria-hidden="true" />}
      </header>
      <nav className="tabs" aria-label="Main">
        <Links page={page} />
      </nav>
    </>
  );
}

function WalletMenu() {
  const { wallet, disconnect } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = ({ target }: MouseEvent) => {
      if (!ref.current?.contains(target as Node)) setOpen(false);
    };
    const onKey = ({ key }: KeyboardEvent) => key === "Escape" && setOpen(false);
    const onLeave = () => setOpen(false);
    addEventListener("hashchange", onLeave);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      removeEventListener("hashchange", onLeave);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  if (!wallet) return null;
  return (
    <div className="wallet-menu" ref={ref}>
      <button
        type="button"
        className="wallet"
        aria-expanded={open}
        onClick={() => setOpen((is) => !is)}
      >
        <img src={wallet.icon ?? "/seatlock-mark.svg"} alt="" width="22" height="22" />
        {ada(wallet.lovelace / 1_000_000n * 1_000_000n)}
      </button>
      {open && (
        <div className="menu">
          <p>
            <strong>{wallet.name}</strong>
            <code>{shorten(wallet.address)}</code>
          </p>
          <p className="quiet">
            {ada(wallet.lovelace)} on {networkName.toLowerCase()}
          </p>
          <Copy text={wallet.address}>Copy address</Copy>
          {faucetUrl && (
            <a className="button" href={faucetUrl} target="_blank" rel="noreferrer">
              Get {adaUnit}
            </a>
          )}
          <button type="button" onClick={disconnect}>
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
