import { useMemo } from "react";

import { TxDialog, WalletDialog } from "./components/ui";
import { useApp } from "./lib/app";
import { isDevnet, network } from "./lib/chain";
import { shorten } from "./lib/format";
import { href, parseRoute, useHash } from "./lib/routes";
import { ClaimPage } from "./pages/claim";
import { CreatePage } from "./pages/create";
import { DoorPage } from "./pages/door";
import { EventPage } from "./pages/event";
import { HomePage } from "./pages/home";
import { TicketsPage } from "./pages/tickets";

function Header() {
  const { wallet, setChoosing, disconnect } = useApp();
  return (
    <header className="top">
      <a className="logo" href={href.home}>
        <img src="/seatlock-lockup-white.svg" alt="SeatLock" width="141" height="40" />
      </a>
      <nav>
        <a href={href.home}>Events</a>
        <a href={href.tickets}>My tickets</a>
        <a href={href.create}>Create event</a>
      </nav>
      {wallet ? (
        <button type="button" className="wallet" onClick={disconnect} title="Disconnect">
          {wallet.name} <span>{shorten(wallet.address)}</span>
        </button>
      ) : (
        <button type="button" className="wallet" onClick={() => setChoosing(true)}>
          Connect wallet
        </button>
      )}
    </header>
  );
}

function Page() {
  const hash = useHash();
  const route = useMemo(() => parseRoute(hash), [hash]);
  switch (route.page) {
    case "home":
      return <HomePage />;
    case "create":
      return <CreatePage />;
    case "tickets":
      return <TicketsPage />;
    case "event":
      return <EventPage key={route.eventId} eventId={route.eventId} />;
    case "door":
      return <DoorPage key={hash} {...route} />;
    case "claim":
      return <ClaimPage key={hash} {...route} />;
    case "missing":
      return (
        <main className="band">
          <h1>Page not found</h1>
          <p>
            That link is incomplete or wrong. <a href={href.home}>See all events</a>
          </p>
        </main>
      );
  }
}

export function App() {
  return (
    <>
      <Header />
      <Page />
      <footer>
        <p>
          {network === "mainnet"
            ? "SeatLock has not been audited."
            : `Running on ${isDevnet ? "a local devnet" : network}, with test ADA. SeatLock has not been audited.`}
        </p>
        <a href="https://github.com/seatlock-cardano/seatlock">Source code</a>
      </footer>
      <WalletDialog />
      <TxDialog />
    </>
  );
}
