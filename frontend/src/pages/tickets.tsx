import { EventCard } from "../components/event-card";
import { Empty, Pending } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { loadMine } from "../lib/data";
import { moneyOf, phaseOf } from "../lib/phase";
import { href } from "../lib/routes";
import type { Wallet } from "../lib/wallet";
import { MySeat } from "./event";
import { ConnectFirst } from "./hosting";

export function TicketsPage() {
  const { wallet } = useApp();
  return (
    <main className="band" tabIndex={-1}>
      <h1>My tickets</h1>
      {wallet ? <Mine wallet={wallet} /> : <ConnectFirst text="Connect the wallet you reserved with." />}
    </main>
  );
}

function Mine({ wallet }: { wallet: Wallet }) {
  const now = useNow();
  const { data, problem, reload } = useChain(`mine:${wallet.keyHash}`, (chain) =>
    loadMine(chain, wallet),
  );
  if (!data) return <Pending problem={problem} reload={reload} shape="rows" />;
  const phaseAt = (seat: (typeof data.seats)[number]) =>
    !seat.isValid || moneyOf(seat.event.record, now) === "refunding"
      ? "refund"
      : phaseOf(seat.event.record, now);
  const byStart = data.seats
    .slice()
    .sort((a, b) => a.event.record.eventStart - b.event.record.eventStart);
  const groups = [
    ["Money to collect", byStart.filter((seat) => phaseAt(seat) === "refund")],
    ["Coming up", byStart.filter((seat) => ["open", "checkin"].includes(phaseAt(seat)))],
    ["Missed", byStart.filter((seat) => phaseAt(seat) === "closed")],
  ] as const;
  return (
    <>
      {data.seats.length === 0 && data.badges.length === 0 && (
        <Empty title="No tickets yet">
          <p>When you reserve a seat, its ticket appears here.</p>
          <a className="button primary" href={href.home}>
            Find an event
          </a>
        </Empty>
      )}
      {groups.map(
        ([title, seats]) =>
          seats.length > 0 && (
            <section key={title}>
              <h2>{title}</h2>
              <div className="seats">
                {seats.map(({ seat, event, details }) => (
                  <MySeat
                    key={`${seat.ref.txHash}${seat.ref.outputIndex}`}
                    event={event}
                    details={details}
                    seat={seat}
                    linked
                  />
                ))}
              </div>
            </section>
          ),
      )}
      {data.badges.length > 0 && (
        <section>
          <h2>You were there</h2>
          <p>Badges in your wallet from events you checked in to.</p>
          <div className="cards">
            {data.badges.map((summary) => (
              <EventCard key={summary.event.eventId} summary={summary} now={now} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
