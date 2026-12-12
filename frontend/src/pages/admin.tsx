import { Empty, Pending } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { loadSummaries } from "../lib/data";
import { moment, plural } from "../lib/format";
import { attendanceNeeded, decisionEnd, moneyOf, reviewEnd } from "../lib/phase";
import { href } from "../lib/routes";
import { ConnectFirst } from "./hosting";

/**
 * Where the SeatLock admin decides the events that cannot confirm themselves:
 * a guest reported a problem, or too few checked in. The admin can approve or
 * reject; it can never take the money.
 */
export function AdminPage() {
  const { wallet } = useApp();
  const admin = useChain("admin:key", async (chain) => chain.seatlockFor().adminKeyHash);
  if (wallet === null) {
    return (
      <main className="band" tabIndex={-1}>
        <h1>Admin</h1>
        <ConnectFirst text="Connect the SeatLock admin wallet." />
      </main>
    );
  }
  if (admin.data === undefined) {
    return (
      <main className="band">
        <Pending problem={admin.problem} reload={admin.reload} />
      </main>
    );
  }
  if (wallet.keyHash !== admin.data) {
    return (
      <main className="narrow band" tabIndex={-1}>
        <h1>Admin</h1>
        <p>Only the SeatLock admin wallet can decide events. This wallet isn’t it.</p>
        <a href={href.home}>See all events</a>
      </main>
    );
  }
  return (
    <main className="band" tabIndex={-1}>
      <h1>Events to decide</h1>
      <p className="lede">
        An event pays its host only if no guest reported a problem and at least 60% of guests
        checked in. Otherwise it waits here. Look at what the host shows on the event’s page, then
        approve it or refund everyone. With no decision in time, everyone is refunded.
      </p>
      <Queue />
    </main>
  );
}

function Queue() {
  const { run } = useApp();
  const now = useNow();
  const { data, problem, reload } = useChain("admin:queue", async (chain) => {
    const seatlock = chain.seatlockFor();
    const summaries = (await loadSummaries(chain)).filter(({ event }) =>
      ["review", "deciding"].includes(moneyOf(event.record, Date.now())),
    );
    const attended = await Promise.all(
      summaries.map(async ({ event }) => (await seatlock.listAttendance(event)).length),
    );
    return summaries
      .map((summary, i) => ({ ...summary, attended: attended[i]! }))
      .filter(
        ({ event, attended }) =>
          event.record.reports.length > 0 ||
          attended < attendanceNeeded(event.record.guests.length),
      );
  });
  if (!data) return <Pending problem={problem} reload={reload} />;
  if (data.length === 0) {
    return (
      <Empty title="Nothing to decide">
        <p>Every event that has finished either confirmed itself or is still on.</p>
      </Empty>
    );
  }
  return (
    <ul className="decisions">
      {data.map(({ event, details, attended }) => {
        const { record } = event;
        const money = moneyOf(record, now);
        const needed = attendanceNeeded(record.guests.length);
        return (
          <li key={event.eventId} className="card">
            <h2>
              <a href={href.event(event.eventId)}>{record.name}</a>
            </h2>
            {details.description && <p className="quiet">{details.description}</p>}
            <ul className="facts">
              <li>
                {attended} of {plural(record.guests.length, "guest")} checked in ({needed} needed)
              </li>
              <li>{plural(record.reports.length, "report")} of a problem</li>
              <li>
                {money === "review"
                  ? `Guests can report until ${moment(reviewEnd(record))}`
                  : `Decide by ${moment(decisionEnd(record))}`}
              </li>
            </ul>
            <div className="buttons">
              <button
                type="button"
                className="primary"
                disabled={money !== "deciding"}
                onClick={() =>
                  run("Approving the event", (chain, { api }) =>
                    chain.seatlockFor(api).decide(event, true),
                  )
                }
              >
                It happened: pay the host
              </button>
              <button
                type="button"
                className="danger"
                onClick={() =>
                  run("Refunding everyone", (chain, { api }) =>
                    chain.seatlockFor(api).decide(event, false),
                  )
                }
              >
                Reject: refund everyone
              </button>
            </div>
            {money === "review" && (
              <p className="quiet">You can approve once guests can no longer report.</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
