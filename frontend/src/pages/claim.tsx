import type { Approval, OutRef } from "seatlock-off-chain";
import { useState } from "react";

import { Check, Pending, Ticket } from "../components/ui";
import { useApp, useChain } from "../lib/app";
import { ada } from "../lib/format";
import { href } from "../lib/routes";

/** Where an approved attendee finishes checking in. */
export function ClaimPage(props: { eventId: string; seat: OutRef; approval: Approval }) {
  const { run, wallet, setChoosing } = useApp();
  const [claimed, setClaimed] = useState(false);
  const { eventId, approval } = props;
  const { data, problem, reload } = useChain(
    `claim:${eventId}:${props.seat.txHash}${props.seat.outputIndex}`,
    async (chain) => {
      const seatlock = chain.seatlockFor();
      const event = await seatlock.getEvent(eventId);
      const seats = event ? await seatlock.listSeats(event) : [];
      const seat = seats.find(
        ({ ref }) =>
          ref.txHash === props.seat.txHash && ref.outputIndex === props.seat.outputIndex,
      );
      return { event, seat };
    },
  );
  if (!data) {
    return (
      <main className="band">
        <Pending problem={problem} reload={reload} />
      </main>
    );
  }
  const { event, seat } = data;
  return (
    <main className="narrow band" tabIndex={-1}>
      <h1>{claimed ? "You’re checked in" : seat ? "Welcome! You’re approved" : "This ticket isn’t waiting any more"}</h1>
      {event && seat && !claimed ? (
        <Ticket>
          <small>{event.record.name}</small>
          <strong className="amount">{ada(event.record.deposit)}</strong>
          <p>
            Take your deposit back
            {approval.mintBadge && ", with a badge that proves you came"}. Do it now: check-in
            closes soon.
          </p>
          <button
            type="button"
            className="primary"
            onClick={async () => {
              if (wallet === null) return setChoosing(true);
              const done = await run("Taking your deposit back", (chain, { api }) =>
                chain.seatlockFor(api).claim(event, seat, approval),
                null,
              );
              if (done) setClaimed(true);
            }}
          >
            {wallet ? "Get my deposit back" : "Connect wallet"}
          </button>
        </Ticket>
      ) : (
        <>
          <p className="success">
            {claimed && <Check size={32} />}
            {claimed
              ? `${event ? ada(event.record.deposit) : "Your deposit"} is back in your wallet${approval.mintBadge ? ", with your badge" : ""}. Enjoy the event!`
              : "You already checked in with it, or it was refunded. If you only just reserved it, wait a minute and scan again."}
          </p>
          <a className="button" href={href.tickets}>
            My tickets
          </a>
        </>
      )}
    </main>
  );
}
