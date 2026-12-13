import { Component, lazy, type ReactNode, Suspense, useEffect, useMemo } from "react";

import { Header } from "./components/header";
import { Pending, TxDialog, WalletDialog } from "./components/ui";
import { network, networkName } from "./lib/chain";
import { adaUnit } from "./lib/format";
import { href, parseRoute, type Route, useHash } from "./lib/routes";
import { HomePage } from "./pages/home";

// The other pages need the Cardano library, so they load after the first one.
const ClaimPage = lazy(() => import("./pages/claim").then((m) => ({ default: m.ClaimPage })));
const CreatePage = lazy(() => import("./pages/create").then((m) => ({ default: m.CreatePage })));
const DoorPage = lazy(() => import("./pages/door").then((m) => ({ default: m.DoorPage })));
const EventPage = lazy(() => import("./pages/event").then((m) => ({ default: m.EventPage })));
const HostingPage = lazy(() => import("./pages/hosting").then((m) => ({ default: m.HostingPage })));
const HowPage = lazy(() => import("./pages/how").then((m) => ({ default: m.HowPage })));
const ManagePage = lazy(() => import("./pages/manage").then((m) => ({ default: m.ManagePage })));
const TicketsPage = lazy(() => import("./pages/tickets").then((m) => ({ default: m.TicketsPage })));
const ScreenPage = lazy(() => import("./pages/door").then((m) => ({ default: m.ScreenPage })));
const AdminPage = lazy(() => import("./pages/admin").then((m) => ({ default: m.AdminPage })));

const TITLES: Partial<Record<Route["page"], string>> = {
  create: "Create an event",
  tickets: "My tickets",
  hosting: "Hosting",
  how: "How it works",
  door: "Door",
  claim: "Check in",
  manage: "Manage event",
  screen: "Door screen",
  admin: "Admin",
};

function Page({ route, hash }: { route: Route; hash: string }) {
  switch (route.page) {
    case "home":
      return <HomePage />;
    case "create":
      return <CreatePage />;
    case "tickets":
      return <TicketsPage />;
    case "hosting":
      return <HostingPage />;
    case "how":
      return <HowPage />;
    case "event":
      return <EventPage key={route.eventId} eventId={route.eventId} />;
    case "manage":
      return <ManagePage key={route.eventId} eventId={route.eventId} isNew={route.isNew} />;
    case "door":
      return <DoorPage key={hash} {...route} />;
    case "claim":
      return <ClaimPage key={hash} {...route} />;
    case "screen":
      return <ScreenPage key={route.eventId} eventId={route.eventId} />;
    case "admin":
      return <AdminPage />;
    case "missing":
      return (
        <main className="band narrow">
          <h1>Page not found</h1>
          <p>That link is incomplete or wrong.</p>
          <a className="button" href={href.home}>
            See all events
          </a>
        </main>
      );
  }
}

/** Keeps a fault in one page from blanking the whole app. */
class Safely extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="band narrow">
        <h1>Something went wrong</h1>
        <p>Your {adaUnit} and your tickets are safe: they are on Cardano, not on this page.</p>
        <button type="button" className="primary" onClick={() => location.reload()}>
          Reload the page
        </button>
      </main>
    );
  }
}

const REPOSITORY = "https://github.com/seatlock-cardano/seatlock";

/** The release this page was built from, linked to its notes; or the commit. */
function BuildLink() {
  const { version, commit } = __BUILD__;
  if (/^v\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
    return <a href={`${REPOSITORY}/releases/tag/${version}`}>{version}</a>;
  }
  return commit ? <a href={`${REPOSITORY}/commit/${commit}`}>{version}</a> : <span>{version}</span>;
}

export function App() {
  const hash = useHash();
  const route = useMemo(() => parseRoute(hash), [hash]);
  useEffect(() => {
    const title = TITLES[route.page];
    document.title = title ? `${title} · SeatLock` : "SeatLock: lock a deposit, show up, get it back";
  }, [route]);
  return (
    <>
      <Header page={route.page} />
      <Safely key={hash}>
        <Suspense
          fallback={
            <main className="band">
              <Pending />
            </main>
          }
        >
          <Page route={route} hash={hash} />
        </Suspense>
      </Safely>
      <footer>
        <p>
          {network === "mainnet"
            ? "SeatLock has not been audited."
            : `Running on ${networkName.toLowerCase()}, with ${adaUnit}. SeatLock has not been audited.`}
        </p>
        <p>
          <a href={href.how}>How it works</a>
          <a href={REPOSITORY}>Source code</a>
          <BuildLink />
        </p>
      </footer>
      <WalletDialog />
      <TxDialog />
    </>
  );
}
