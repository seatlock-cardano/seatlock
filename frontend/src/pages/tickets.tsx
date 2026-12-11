import { isWellFormed, type SeatLockEvent } from "seatlock-off-chain";

import { Pending, Ticket } from "../components/ui";
import { useApp, useChain, useNow, type App } from "../lib/app";
import { ada, moment } from "../lib/format";
import { href } from "../lib/routes";
import { MySeat, Refund } from "./event";
import { EventTicket } from "./home";

export function TicketsPage() {
  const app = useApp();
  return (
    <main>
      <section className="title band">
        <h1>My tickets</h1>
        <p>Your seats, the events you run, and payouts coming to you.</p>
      </section>
      <div className="band">
        {app.wallet ? (
          <Mine app={app} />
        ) : (
          <div className="notice">
            <p>Connect the wallet you registered with.</p>
            <button type="button" className="primary" onClick={() => app.setChoosing(true)}>
              Connect wallet
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

function Mine({ app: { wallet, run } }: { app: App }) {
  const now = useNow();
  const { data, problem, reload } = useChain(`mine:${wallet?.keyHash}`, async (chain) => {
    const seatlock = chain.seatlockFor(wallet!.api);
    const [events, seats, payouts] = await Promise.all([
      seatlock.listEvents(),
      seatlock.listSeatsOf(wallet!.address),
      seatlock.listPayouts(),
    ]);
    return { events, seats, payouts };
  });
  if (!data) return <Pending problem={problem} reload={reload} />;

  const byId = new Map<string, SeatLockEvent>(data.events.map((e) => [e.eventId, e]));
  const seats = data.seats.flatMap((seat) => {
    const event = byId.get(seat.eventId);
    return event ? [{ seat, event }] : [];
  });
  const organized = data.events.filter((event) => event.record.organizer === wallet?.keyHash);

  return (
    <>
      <section>
        <h2>Your seats</h2>
        {seats.length === 0 && (
          <p>
            None yet. <a href={href.home}>Find an event</a>
          </p>
        )}
        <div className="seats">
          {seats.map(({ seat, event }) => (
            <div key={`${seat.ref.txHash}${seat.ref.outputIndex}`}>
              <MySeat event={event} seat={seat} />
              {event.record.status === "cancelled" && isWellFormed(seat, event.record) && (
                <Refund event={event} seats={[seat]} />
              )}
            </div>
          ))}
        </div>
      </section>
      {organized.length > 0 && (
        <section>
          <h2>Events you run</h2>
          <div className="events">
            {organized.map((event) => (
              <EventTicket key={event.eventId} event={event} now={now} />
            ))}
          </div>
        </section>
      )}
      {data.payouts.length > 0 && (
        <section>
          <h2>Payouts</h2>
          <div className="seats">
            {data.payouts.map((payout) => (
              <Ticket key={`${payout.ref.txHash}${payout.ref.outputIndex}`} className="seat">
                <small>Ready to withdraw</small>
                <strong className="amount">{ada(payout.claimable)}</strong>
                <p>
                  {ada(payout.locked)} in all. The last of it is ready on{" "}
                  {moment(payout.terms.endTime)}.
                </p>
                <button
                  type="button"
                  className="primary"
                  disabled={payout.claimable === 0n}
                  onClick={() =>
                    run("Withdrawing", (chain, { api }) =>
                      chain.seatlockFor(api).claimPayout(payout),
                    )
                  }
                >
                  Withdraw
                </button>
              </Ticket>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
