import {
  type Approval,
  DOOR_CODE_EVERY_MS,
  isWellFormed,
  type OutRef,
  type Seat,
  type SeatLockEvent,
  signApproval,
  signDoorCode,
} from "seatlock-off-chain";
import { useEffect, useState } from "react";

import { Scanner } from "../components/scanner";
import { Pending, Qr } from "../components/ui";
import { useChain, useNow } from "../lib/app";
import { clock, moment, plural, shorten } from "../lib/format";
import { phaseOf } from "../lib/phase";
import { href, link, parseRoute } from "../lib/routes";
import { doorKeys } from "../lib/door";

const sameRef = (a: OutRef, b: OutRef) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;
const refKey = (ref: OutRef) => `${ref.txHash}.${ref.outputIndex}`;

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
      <p>
        <a href={href.screen(eventId)}>Door screen</a>: a code guests scan to check themselves in.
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
  const [approved, setApproved] = useState<{ seat: Seat; approval: Approval }>();
  const { eventId } = event;

  if (approved) {
    const url = link(href.claim(eventId, approved.seat.ref, approved.approval));
    return (
      <div className="verdict good">
        <h2>They’re in</h2>
        <p>
          Ask them to scan this with their phone and confirm with their wallet. That checks them in
          and gives them their badge
          {event.record.deposit > 0n && ", with their deposit back"}.
        </p>
        <Qr text={url} label="Check-in code for the guest" />
        <button type="button" className="primary" onClick={onDone}>
          Next person
        </button>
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
    const subject = { eventId, attendeeKeyHash: seat.attendeeKeyHash!, seat: seat.ref };
    setApproved({ seat, approval: signApproval(secretKey, subject) });
  };
  return (
    <div className="verdict">
      <h2>Valid ticket</h2>
      <p className="quiet">
        <code>{shorten(seat.attendee)}</code>
      </p>
      <div className="buttons">
        <button type="button" className="primary" disabled={!isOpen} onClick={approve}>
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

/**
 * Codes are dated a little in the past, so a node whose clock is behind still
 * takes them. Each lasts two minutes on chain; the screen shows a new one
 * every 15 seconds, so a photo of it soon stops working.
 */
const DOOR_CODE_BACKDATE_MS = 30_000;

function useTick(every: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** The door's screen: guests scan it and confirm with their own wallet. */
export function ScreenPage({ eventId }: { eventId: string }) {
  const now = useTick(DOOR_CODE_EVERY_MS);
  const { data, problem, reload } = useChain(`door:${eventId}:event`, (chain) =>
    chain.seatlockFor().getEvent(eventId),
  );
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
  const event = data;
  const { record } = event;
  const key = doorKeys.for(event);
  const phase = phaseOf(record, now);
  if (key === null) {
    return (
      <main className="narrow band" tabIndex={-1}>
        <h1>{record.name}</h1>
        <p>
          Only a device set up for the door can show the door screen. Open the staff link from the
          organizer on it first.
        </p>
        <a href={href.event(eventId)}>See the event</a>
      </main>
    );
  }
  const slot = Math.floor(now / DOOR_CODE_EVERY_MS) * DOOR_CODE_EVERY_MS;
  const approval = signDoorCode(key, eventId, slot - DOOR_CODE_BACKDATE_MS);
  const left = Math.ceil((slot + DOOR_CODE_EVERY_MS - now) / 1000);
  return (
    <main className="door-screen band" tabIndex={-1}>
      <h1>{record.name}</h1>
      {phase === "checkin" && approval.kind === "door" ? (
        <>
          <p className="lede">Scan to check in. Then confirm with your wallet.</p>
          <Qr text={link(href.checkIn(eventId, approval))} label="Door check-in code" />
          <p className="quiet" aria-live="off">
            New code in {left} s. Check-in closes at {clock(record.claimDeadline)}.
          </p>
        </>
      ) : (
        <p className={`pill ${phase}`}>
          {phase === "open" && `Check-in opens ${moment(record.eventStart)}`}
          {phase === "closed" && "Check-in has closed"}
          {phase === "cancelled" && "This event was cancelled"}
        </p>
      )}
      <a href={href.door(eventId)}>Back to the scanner</a>
    </main>
  );
}
