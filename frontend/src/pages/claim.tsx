import { type Approval, badgeLook, DOOR_CODE_LIFE_MS, type OutRef } from "seatlock-off-chain";
import { useState } from "react";

import { Check, Pending, Ticket } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { ada } from "../lib/format";
import { href } from "../lib/routes";

/**
 * Where a guest finishes checking in: with the code the door staff showed
 * them for their ticket, or the one on the door's screen.
 */
export function ClaimPage(props: { eventId: string; seat?: OutRef; approval: Approval }) {
  const { run, wallet, setChoosing } = useApp();
  const now = useNow();
  const [claimed, setClaimed] = useState(false);
  const { eventId, approval } = props;
  const atDoor = approval.kind === "door";
  // A door code fits any guest: find the seat of the wallet scanning it.
  const who = props.seat ? `${props.seat.txHash}${props.seat.outputIndex}` : (wallet?.address ?? "");
  const { data, problem, reload } = useChain(`claim:${eventId}:${who}`, async (chain) => {
    const seatlock = chain.seatlockFor();
    const event = await seatlock.getEvent(eventId);
    if (event === null) return { event, seat: undefined, details: {} };
    const [seats, details] = await Promise.all([
      seatlock.listSeats(event),
      chain.readDetails([event]),
    ]);
    const seat = seats.find((s) =>
      props.seat
        ? s.ref.txHash === props.seat.txHash && s.ref.outputIndex === props.seat.outputIndex
        : s.attendee === wallet?.address && chain.sdk.isWellFormed(s, event.record),
    );
    return { event, seat, details: details.get(eventId) ?? {} };
  });

  if (atDoor && wallet === null && !claimed) {
    return (
      <main className="narrow band" tabIndex={-1}>
        <h1>Welcome!</h1>
        <p>Connect the wallet you registered with to check in.</p>
        <button type="button" className="primary" onClick={() => setChoosing(true)}>
          Connect wallet
        </button>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="band">
        <Pending problem={problem} reload={reload} />
      </main>
    );
  }
  const { event, seat, details } = data;
  const expired = atDoor && now >= approval.time + DOOR_CODE_LIFE_MS;
  const deposit = event?.record.deposit ?? 0n;

  if (event && seat && !claimed) {
    return (
      <main className="narrow band" tabIndex={-1}>
        <h1>Welcome! You’re approved</h1>
        <Ticket>
          <small>{event.record.name}</small>
          {deposit > 0n && <strong className="amount">{ada(deposit)}</strong>}
          <p>
            Confirm with your wallet to check in. You get a badge that proves you came
            {deposit > 0n && ", and your deposit back"}.
          </p>
          {expired ? (
            <p className="problem" role="alert">
              This code has expired. Scan the door’s screen again.
            </p>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={async () => {
                if (wallet === null) return setChoosing(true);
                const done = await run(
                  "Checking you in",
                  (chain, { api }) =>
                    chain.seatlockFor(api).claim(event, seat, approval, badgeLook(event, details)),
                  null,
                );
                if (done) setClaimed(true);
              }}
            >
              {wallet ? "Check me in" : "Connect wallet"}
            </button>
          )}
        </Ticket>
      </main>
    );
  }
  return (
    <main className="narrow band" tabIndex={-1}>
      <h1>{claimed ? "You’re checked in" : "No ticket waiting here"}</h1>
      <p className={claimed ? "success" : undefined}>
        {claimed && <Check size={32} />}
        {claimed
          ? `Your badge is in your wallet${deposit > 0n ? `, with your ${ada(deposit)} deposit` : ""}. Enjoy the event!`
          : event === null
            ? "This event doesn’t exist."
            : atDoor
              ? "This wallet has no ticket for this event, or it already checked in. Connect the wallet you registered with. If you only just registered, wait a minute and scan again."
              : "You already checked in with it, or it was refunded. If you only just reserved it, wait a minute and scan again."}
      </p>
      <a className="button" href={href.tickets}>
        My tickets
      </a>
    </main>
  );
}
