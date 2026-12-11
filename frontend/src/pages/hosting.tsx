import { EventCard } from "../components/event-card";
import { Empty, Pending, Ticket } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { loadMine, type Mine } from "../lib/data";
import { ada, moment } from "../lib/format";
import { phaseOf } from "../lib/phase";
import { href } from "../lib/routes";
import type { Wallet } from "../lib/wallet";

export function HostingPage() {
  const { wallet } = useApp();
  return (
    <main className="band" tabIndex={-1}>
      <div className="section-head">
        <h1>Hosting</h1>
        {wallet && (
          <a className="button primary" href={href.create}>
            Create event
          </a>
        )}
      </div>
      {wallet ? <Hosted wallet={wallet} /> : <ConnectFirst text="Connect the wallet you host with." />}
    </main>
  );
}

export function ConnectFirst({ text }: { text: string }) {
  const { setChoosing, connecting } = useApp();
  return (
    <Empty title={text}>
      <button type="button" className="primary" disabled={connecting} onClick={() => setChoosing(true)}>
        {connecting ? "Connecting…" : "Connect wallet"}
      </button>
    </Empty>
  );
}

function Hosted({ wallet }: { wallet: Wallet }) {
  const now = useNow();
  const { data, problem, reload } = useChain(`mine:${wallet.keyHash}`, (chain) =>
    loadMine(chain, wallet),
  );
  if (!data) return <Pending problem={problem} reload={reload} shape="cards" />;
  const hosted = data.summaries
    .filter(({ event }) => event.record.organizer === wallet.keyHash)
    .sort((a, b) => b.event.record.eventStart - a.event.record.eventStart);
  const isOver = (summary: (typeof hosted)[number]) =>
    ["closed", "cancelled"].includes(phaseOf(summary.event.record, now));
  const groups = [
    ["Coming up", hosted.filter((summary) => !isOver(summary)).reverse()],
    ["Past", hosted.filter(isOver)],
  ] as const;
  return (
    <>
      <Payouts payouts={data.payouts} />
      {hosted.length === 0 && (
        <Empty title="You haven’t hosted anything yet">
          <p>Set the date and the deposit, share the link, and scan people in at the door.</p>
          <a className="button primary" href={href.create}>
            Create your first event
          </a>
        </Empty>
      )}
      {groups.map(
        ([title, summaries]) =>
          summaries.length > 0 && (
            <section key={title}>
              <h2>{title}</h2>
              <div className="cards">
                {summaries.map((summary) => (
                  <EventCard
                    key={summary.event.eventId}
                    summary={summary}
                    now={now}
                    to={href.manage(summary.event.eventId)}
                  />
                ))}
              </div>
            </section>
          ),
      )}
    </>
  );
}

function Payouts({ payouts }: { payouts: Mine["payouts"] }) {
  const { run } = useApp();
  if (payouts.length === 0) return null;
  return (
    <section>
      <h2>Your payouts</h2>
      <div className="cards">
        {payouts.map((payout) => (
          <Ticket key={`${payout.ref.txHash}${payout.ref.outputIndex}`} className="payout">
            <small>Ready to withdraw</small>
            <strong className="amount">{ada(payout.claimable)}</strong>
            <p className="quiet">
              Of {ada(payout.locked)}. The rest arrives bit by bit until {moment(payout.terms.endTime)}.
            </p>
            <button
              type="button"
              className="primary"
              disabled={payout.claimable === 0n}
              onClick={() =>
                run(
                  "Withdrawing",
                  (chain, { api }) => chain.seatlockFor(api).claimPayout(payout),
                  "The money is in your wallet.",
                )
              }
            >
              Withdraw
            </button>
          </Ticket>
        ))}
      </div>
    </section>
  );
}
