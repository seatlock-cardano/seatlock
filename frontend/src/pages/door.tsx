import {
  type Approval,
  isWellFormed,
  type OutRef,
  type Seat,
  type SeatLockEvent,
  signApproval,
} from "seatlock-off-chain";
import { useEffect, useState } from "react";

import { Scanner } from "../components/scanner";
import { Check, Pending, Qr } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { clock, moment, plural, shorten } from "../lib/format";
import { phaseOf } from "../lib/phase";
import { href, link, parseRoute } from "../lib/routes";
import { doorKeys } from "../lib/door";
import { storage } from "../lib/storage";

const sameRef = (a: OutRef, b: OutRef) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;
const refKey = (ref: OutRef) => `${ref.txHash}.${ref.outputIndex}`;

/** Attendees this device gave a badge to, by the seat that earned it. */
type Badges = Record<string, string>;
const badges = {
  get(eventId: string): Badges {
    try {
      return JSON.parse(storage.get(`badges:${eventId}`) ?? "{}") as Badges;
    } catch {
      return {};
    }
  },
  add(eventId: string, attendeeKeyHash: string, seat: OutRef) {
    storage.set(
      `badges:${eventId}`,
      JSON.stringify({ ...badges.get(eventId), [attendeeKeyHash]: refKey(seat) }),
    );
  },
};

type DoorProps = { eventId: string; seat?: OutRef; doorKey?: string };

export function DoorPage({ eventId, seat, doorKey }: DoorProps) {
  // A door link sets this device up. Then take the key out of the address bar.
  const [saved, setSaved] = useState(doorKey === undefined);
  useEffect(() => {
    if (doorKey === undefined) return;
    doorKeys.add(eventId, doorKey);
    history.replaceState(null, "", href.door(eventId));
    setSaved(true);
  }, [eventId, doorKey]);
  return saved ? <Door eventId={eventId} scanned={seat} /> : null;
}

function Door({ eventId, scanned }: { eventId: string; scanned?: OutRef }) {
  const now = useNow();
  const [ref, setRef] = useState<OutRef | undefined>(scanned);
  const [misread, setMisread] = useState("");
  const { data, problem, reload } = useChain(`door:${eventId}`, async (chain) => {
    const seatlock = chain.seatlockFor();
    const event = await seatlock.getEvent(eventId);
    return event && { event, seats: await seatlock.listSeats(event) };
  });

  if (data === undefined) {
    return (
      <main className="band">
        <Pending problem={problem} reload={reload} />
      </main>
    );
  }
  if (data === null) {
    return (
      <main className="band">
        <h1>Event not found</h1>
        <a href={href.home}>See all events</a>
      </main>
    );
  }
  const { event, seats } = data;
  const { record } = event;
  const key = doorKeys.for(event);
  const valid = seats.filter((seat) => isWellFormed(seat, record) && seat.attendeeKeyHash);
  const phase = phaseOf(record, now);

  if (key === null) {
    return (
      <main className="narrow band" tabIndex={-1}>
        <h1>{record.name}</h1>
        {scanned ? (
          <>
            <p>Show this ticket to the staff at the door.</p>
            <Qr text={link(href.ticket(eventId, scanned))} label="The ticket's QR code" />
          </>
        ) : (
          <p>This device isn’t set up as a scanner. Open the staff link from the organizer on it.</p>
        )}
        <a href={href.event(eventId)}>See the event</a>
      </main>
    );
  }

  const read = (text: string) => {
    const at = text.indexOf("#");
    const route = parseRoute(at < 0 ? "missing" : text.slice(at));
    if (route.page !== "door" || route.seat === undefined) {
      setMisread("That code isn’t a SeatLock ticket.");
    } else if (route.eventId !== eventId) {
      setMisread("That ticket is for another event.");
    } else {
      setMisread("");
      setRef(route.seat);
    }
  };

  return (
    <main className="door band" tabIndex={-1}>
      <h1>{record.name}</h1>
      <p className={`pill ${phase}`}>
        {phase === "open" && `Check-in opens ${moment(record.eventStart)}`}
        {phase === "checkin" && `Check-in open until ${clock(record.claimDeadline)}`}
        {phase === "closed" && "Check-in has closed"}
        {phase === "cancelled" && "This event was cancelled"}
      </p>
      {ref ? (
        <CheckIn
          key={refKey(ref)}
          event={event}
          seat={valid.find((seat) => sameRef(seat.ref, ref))}
          secretKey={key}
          isOpen={phase === "checkin"}
          onDone={() => {
            setRef(undefined);
            if (scanned) history.replaceState(null, "", href.door(eventId));
          }}
        />
      ) : (
        <>
          {phase === "checkin" && <Scanner onRead={read} />}
          {misread && (
            <p className="problem" role="alert">
              {misread}
            </p>
          )}
          {phase === "open" && (
            <p>This device is ready. The scanner starts when check-in opens.</p>
          )}
          <h2>{plural(valid.length, "seat")} not checked in</h2>
          <ul className="seat-list">
            {valid.map((seat) => (
              <li key={refKey(seat.ref)}>
                <button type="button" disabled={phase !== "checkin"} onClick={() => setRef(seat.ref)}>
                  <code>{shorten(seat.attendee)}</code>
                  <span>Check in</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

type CheckInProps = {
  event: SeatLockEvent;
  seat?: Seat;
  secretKey: string;
  isOpen: boolean;
  onDone: () => void;
};

function CheckIn({ event, seat, secretKey, isOpen, onDone }: CheckInProps) {
  const { run, wallet } = useApp();
  const [approved, setApproved] = useState<{ seat: Seat; approval: Approval }>();
  const [claimed, setClaimed] = useState(false);
  const { eventId } = event;
  const attendee = seat?.attendee;
  const hasBadge = useChain(`badge:${eventId}:${attendee}`, async (chain) =>
    attendee ? chain.seatlockFor().hasBadge(eventId, attendee) : false,
  );

  if (claimed || (approved && !seat)) {
    return (
      <div className="verdict good">
        <Check size={72} />
        <h2>Checked in</h2>
        <p>Their deposit is on its way back to them.</p>
        <button type="button" className="primary" onClick={onDone}>
          Next person
        </button>
      </div>
    );
  }
  if (approved) {
    const { approval } = approved;
    const url = link(href.claim(eventId, approved.seat.ref, approval));
    return (
      <div className="verdict good">
        <h2>They’re in</h2>
        <p>
          Ask them to scan this with their phone. It gives their deposit back
          {approval.mintBadge && ", and their badge"}.
        </p>
        <Qr text={url} label="Approval code for the attendee" />
        <div className="buttons">
          <button type="button" className="primary" onClick={onDone}>
            Next person
          </button>
          {wallet && (
            <button
              type="button"
              onClick={async () => {
                const done = await run("Checking them in", (chain, { api }) =>
                  chain.seatlockFor(api).claim(event, approved.seat, approval),
                );
                if (done) setClaimed(true);
              }}
            >
              Send it for them (you pay the fee)
            </button>
          )}
        </div>
      </div>
    );
  }
  if (seat === undefined) {
    return (
      <div className="verdict bad">
        <h2>Don’t let them in yet</h2>
        <p>
          This ticket has already been used, or isn’t paid in full. If they registered in the last
          minute, wait and scan again.
        </p>
        <button type="button" className="primary" onClick={onDone}>
          Back
        </button>
      </div>
    );
  }

  const approve = () => {
    const attendeeKeyHash = seat.attendeeKeyHash!;
    // One badge each: not if they have one, or got one here for another seat.
    const earnedBy = badges.get(eventId)[attendeeKeyHash];
    const mintBadge = !hasBadge.data && (!earnedBy || earnedBy === refKey(seat.ref));
    if (mintBadge) badges.add(eventId, attendeeKeyHash, seat.ref);
    const subject = { eventId, attendeeKeyHash, seat: seat.ref };
    setApproved({ seat, approval: signApproval(secretKey, subject, mintBadge) });
  };
  return (
    <div className="verdict">
      <h2>Valid ticket</h2>
      <p className="quiet">
        <code>{shorten(seat.attendee)}</code>
      </p>
      <div className="buttons">
        <button
          type="button"
          className="primary"
          disabled={!isOpen || (hasBadge.data === undefined && hasBadge.problem === undefined)}
          onClick={approve}
        >
          Let them in
        </button>
        <button type="button" onClick={onDone}>
          Back
        </button>
      </div>
      {!isOpen && <p className="quiet">Check-in isn’t open.</p>}
    </div>
  );
}
