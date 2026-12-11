import {
  DETAILS_LIMITS,
  detailsProblems,
  type EventDetails,
  isWellFormed,
  MAX_BATCH,
  newScannerKey,
  seatPrice,
} from "seatlock-off-chain";
import { type FormEvent, useEffect, useState } from "react";

import { Field, focusProblem } from "../components/form";
import { LocationField } from "../components/location-field";
import { Check, Copy, Qr, Share } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { download, fileName } from "../lib/calendar";
import { type EventView, loadEvent } from "../lib/data";
import { ada, duration, moment, plural, shorten, span } from "../lib/format";
import { type Guard, text, webAddress, wholeNumber } from "../lib/input";
import { phaseLabel, phaseOf } from "../lib/phase";
import { href, link } from "../lib/routes";
import { doorKeys } from "../lib/door";
import { draftOf } from "../lib/storage";
import { savedWhere, type Where, whereDetails, whereOf, whereProblem } from "../lib/where";
import { EventState } from "./event";
import { ConnectFirst } from "./hosting";

export function ManagePage({ eventId, isNew }: { eventId: string; isNew: boolean }) {
  const { wallet } = useApp();
  const loaded = useChain(`event:${eventId}`, (chain) => loadEvent(chain, eventId));
  const { data } = loaded;
  if (!data) return <EventState loaded={loaded} />;
  if (wallet?.keyHash !== data.event.record.organizer) {
    return (
      <main className="band" tabIndex={-1}>
        <h1>{data.event.record.name}</h1>
        {wallet ? (
          <div className="notice">
            <p>Only the wallet that created this event can manage it.</p>
            <a className="button" href={href.event(eventId)}>
              See the event
            </a>
          </div>
        ) : (
          <ConnectFirst text="Connect the wallet that created this event." />
        )}
      </main>
    );
  }
  return <Manage view={data} isNew={isNew} />;
}

function Manage({ view, isNew }: { view: EventView; isNew: boolean }) {
  const now = useNow();
  const { event, details, valid, revenue } = view;
  const { record, eventId } = event;
  const phase = phaseOf(record, now);
  const isPaid = record.ticketPrice > 0n;
  const isOn = phase === "open" || phase === "checkin";
  const stats: [string, string][] = [
    [
      phase === "open" ? "Seats reserved" : phase === "closed" ? "Didn’t come" : "Not checked in yet",
      `${valid.length.toLocaleString()}${phase === "open" && details.capacity ? ` of ${details.capacity.toLocaleString()}` : ""}`,
    ],
    ["Held for guests", ada(seatPrice(record) * BigInt(valid.length))],
  ];
  if (isPaid) stats.push(["Ticket money", ada(revenue.reduce((sum, r) => sum + r.lovelace, 0n))]);

  return (
    <main className="band manage" tabIndex={-1}>
      {isNew && phase === "open" && (
        <div className="notice celebrate" role="status">
          <Check size={44} />
          <div>
            <h2>Your event is live</h2>
            <p>Share the link with your guests, and set up the door before the day.</p>
          </div>
        </div>
      )}
      <div className="section-head">
        <div>
          <p className={`pill ${phase}`}>{phaseLabel(record, now)}</p>
          <h1>{record.name}</h1>
          <p className="quiet">{span(record.eventStart, record.eventEnd)}</p>
        </div>
        <a className="button" href={href.event(eventId)}>
          See guest page
        </a>
      </div>
      <dl className="stats">
        {stats.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="panels">
        <div>
          {phase === "closed" && <Collect view={view} />}
          {isPaid && phase !== "cancelled" && <TicketMoney view={view} />}
          {phase === "checkin" && <Door view={view} />}
          {isOn && <Invite view={view} />}
          {phase === "open" && <Door view={view} />}
          {phase === "cancelled" && (
            <section className="panel">
              <h2>Cancelled</h2>
              <p>
                Guests can get their money back from the event’s page. You can also send it to them
                there.
              </p>
              <a className="button" href={href.event(eventId)}>
                Go to refunds
              </a>
            </section>
          )}
        </div>
        {isOn && (
          <div>
            <Guests view={view} />
            {phase === "open" && (
              <>
                <EditDetails
                  key={`${event.utxo.input.txHash}${Object.keys(details).length}`}
                  view={view}
                />
                <Cancel view={view} />
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

function Invite({ view: { event, details } }: { view: EventView }) {
  const url = link(href.event(event.eventId));
  return (
    <section className="panel">
      <h2>Invite people</h2>
      <p>
        {details.unlisted
          ? "This event is unlisted, so people need this link to find it."
          : "Send this link, or print the code on a poster."}
      </p>
      <div className="with-qr">
        <Qr text={url} label="QR code of the event page" />
        <div className="buttons">
          <Copy text={url}>Copy link</Copy>
          {typeof navigator.share === "function" && <Share title={event.record.name} url={url} />}
        </div>
      </div>
    </section>
  );
}

function Door({ view: { event } }: { view: EventView }) {
  const { run } = useApp();
  const [replacing, setReplacing] = useState(false);
  const now = useNow();
  const key = doorKeys.for(event);
  const { eventId, record } = event;
  const replace = () => {
    setReplacing(false);
    const fresh = newScannerKey();
    run(
      "Replacing the door key",
      async (chain, { api }) => {
        const built = await chain.seatlockFor(api).updateScanner(event, fresh.publicKey);
        doorKeys.add(eventId, fresh.secretKey);
        return built;
      },
      "The door key is replaced. Old staff links no longer work.",
    );
  };
  return (
    <section className="panel">
      <h2>The door</h2>
      {key ? (
        <>
          <p>
            {now < record.eventStart
              ? "When the event starts, open the scanner on a phone or laptop with a camera and scan each guest’s ticket."
              : "Check-in is open. Scan each guest’s ticket."}
          </p>
          <div className="buttons">
            <a className="button primary" href={href.door(eventId)}>
              Open scanner
            </a>
            <Copy text={link(href.doorKey(eventId, key))}>Copy staff link</Copy>
          </div>
          <p className="quiet">
            The staff link turns another device into a scanner. Open it on a second device now, so a
            lost phone doesn’t stop your event. Anyone who has it can check people in.
          </p>
        </>
      ) : (
        <p>
          This browser can’t check people in. Open this page where you created the event, or use a
          staff link. If both are lost, make a new door key.
        </p>
      )}
      {replacing ? (
        <div className="notice">
          <p>Every scanner and staff link you set up before will stop working.</p>
          <div className="buttons">
            <button type="button" className="danger" onClick={replace}>
              Make a new door key
            </button>
            <button type="button" onClick={() => setReplacing(false)}>
              Keep this one
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={key ? "text" : "primary"} onClick={() => setReplacing(true)}>
          {key ? "Lost a device? Replace the door key" : "Make a new door key"}
        </button>
      )}
    </section>
  );
}

function Guests({ view: { event, valid } }: { view: EventView }) {
  const csv = () =>
    download(
      `${fileName(event.record.name)}-guests.csv`,
      "text/csv",
      `address,seat\r\n${valid.map((s) => `${s.attendee},${s.ref.txHash}#${s.ref.outputIndex}`).join("\r\n")}\r\n`,
    );
  return (
    <section className="panel">
      <h2>Guests</h2>
      {valid.length === 0 ? (
        <p>Nobody is on the list right now. Guests leave it when they check in or are refunded.</p>
      ) : (
        <>
          <p>{plural(valid.length, "seat")} not checked in yet, by wallet address.</p>
          <ul className="guests">
            {valid.slice(0, 50).map((seat) => (
              <li key={`${seat.ref.txHash}${seat.ref.outputIndex}`}>
                <code>{shorten(seat.attendee)}</code>
              </li>
            ))}
          </ul>
          <button type="button" onClick={csv}>
            Download list
          </button>
        </>
      )}
    </section>
  );
}

type Draft = {
  form: { host: string; description: string; link: string; capacity: string; unlisted: boolean };
  where: Where;
};

function EditDetails({ view: { event, details } }: { view: EventView }) {
  const { run } = useApp();
  // What is being typed outlasts anything that takes this form off the page.
  const draft = draftOf<Draft>(`edit:${event.eventId}`);
  const [saved] = useState(draft.get);
  const [open, setOpen] = useState(saved !== null);
  const published: Draft["form"] = {
    host: details.host ?? "",
    description: details.description ?? "",
    link: details.link ?? "",
    capacity: details.capacity?.toString() ?? "",
    unlisted: details.unlisted ?? false,
  };
  const [form, setForm] = useState(saved?.form ?? published);
  const [where, setWhere] = useState(() => (saved ? savedWhere(saved.where) : whereOf(details)));
  useEffect(() => {
    if (open) draft.set({ form, where });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form, where]);
  const close = () => {
    draft.remove();
    setOpen(false);
    // Next time, start from what is published.
    setForm(published);
    setWhere(whereOf(details));
  };
  const [problems, setProblems] = useState<Partial<Record<keyof typeof form, string>>>({});
  const [tried, setTried] = useState(false);
  const save = (submission: FormEvent) => {
    submission.preventDefault();
    let url = form.link.trim();
    if (url && !/^[a-z]+:/i.test(url)) url = `https://${url}`;
    const next: EventDetails = {
      ...details,
      host: form.host.trim() || undefined,
      description: form.description.trim() || undefined,
      ...whereDetails(where),
      link: url || undefined,
      capacity: form.capacity.trim() ? Number(form.capacity) : undefined,
      unlisted: form.unlisted || undefined,
    };
    const found: typeof problems = {};
    for (const field of ["host", "description", "link"] as const) {
      const [problem] = detailsProblems({ [field]: next[field] });
      if (problem) found[field] = problem;
    }
    if (detailsProblems({ capacity: next.capacity }).length > 0) {
      found.capacity = "Enter 1 or more, or leave it empty.";
    }
    setProblems(found);
    setTried(true);
    if (Object.keys(found).length > 0 || whereProblem(where)) return focusProblem();
    run(
      "Saving the details",
      (chain, { api }) => chain.seatlockFor(api).updateDetails(event, next),
      "Your guests now see the new details.",
    ).then((done) => done && close());
  };
  const field = (
    id: "host" | "description" | "link" | "capacity",
    label: string,
    guard: Guard,
    more: Partial<Parameters<typeof Field>[0]> = {},
  ) => (
    <Field
      id={`edit-${id}`}
      label={label}
      value={form[id]}
      problem={problems[id]}
      onChange={(value) => setForm((f) => ({ ...f, [id]: value }))}
      guard={guard}
      {...more}
    />
  );
  return (
    <section className="panel">
      <h2>Details</h2>
      <p>Change the description, place or guest limit. The date, deposit and price are fixed.</p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)}>
          Edit details
        </button>
      ) : (
        <form onSubmit={save} noValidate>
          {field("host", "Hosted by", text(DETAILS_LIMITS.host), { limit: DETAILS_LIMITS.host })}
          {field("description", "What is it about?", text(DETAILS_LIMITS.description, { lines: true }), {
            rows: 5,
            limit: DETAILS_LIMITS.description,
          })}
          <LocationField value={where} onChange={setWhere} tried={tried} />
          {field("link", "Web page", webAddress(DETAILS_LIMITS.link), {
            input: { inputMode: "url", placeholder: "https://" },
          })}
          {field("capacity", "Guest limit", wholeNumber(), {
            input: { inputMode: "numeric", placeholder: "No limit" },
          })}
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.unlisted}
              onChange={({ target }) => setForm((f) => ({ ...f, unlisted: target.checked }))}
            />
            Unlisted: only people with the link can find it on SeatLock
          </label>
          <div className="buttons">
            <button type="submit" className="primary">
              Save
            </button>
            <button type="button" onClick={close}>
              Discard changes
            </button>
          </div>
          <p className="quiet">Saving costs a small network fee.</p>
        </form>
      )}
    </section>
  );
}

function Cancel({ view: { event } }: { view: EventView }) {
  const { run } = useApp();
  const [confirming, setConfirming] = useState(false);
  return (
    <section className="panel">
      <h2>Cancel the event</h2>
      <p>
        Not going ahead? Cancel here before it starts, so your guests get all their money back.
        Telling them isn’t enough, and once it starts it’s too late.
      </p>
      {confirming ? (
        <div className="notice">
          <p>
            <strong>This can’t be undone.</strong> People will see that the event was cancelled.
          </p>
          <div className="buttons">
            <button
              type="button"
              className="danger"
              onClick={() => {
                setConfirming(false);
                run(
                  "Cancelling the event",
                  (chain, { api }) => chain.seatlockFor(api).cancelEvent(event),
                  "The event is cancelled. Guests can now get their money back.",
                );
              }}
            >
              Cancel the event
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)}>
          Cancel event
        </button>
      )}
    </section>
  );
}

function Collect({ view: { event, seats } }: { view: EventView }) {
  const { run } = useApp();
  const missed = seats.filter((seat) => isWellFormed(seat, event.record));
  const batch = missed.slice(0, MAX_BATCH);
  return (
    <section className="panel">
      <h2>Missed deposits</h2>
      {missed.length === 0 ? (
        <p>Nothing left to collect.</p>
      ) : (
        <>
          <p>
            {plural(missed.length, "guest")} didn’t check in.
            {missed.length > MAX_BATCH && ` You collect ${MAX_BATCH} at a time.`}
          </p>
          <button
            type="button"
            className="primary"
            onClick={() =>
              run(
                "Collecting deposits",
                (chain, { api }) => chain.seatlockFor(api).sweep(event, batch),
                event.record.ticketPrice > 0n
                  ? "Collected. It is now with your ticket money."
                  : "The deposits are in your wallet.",
              )
            }
          >
            Collect {plural(batch.length, "deposit")}
          </button>
        </>
      )}
    </section>
  );
}

function TicketMoney({ view: { event, revenue } }: { view: EventView }) {
  const { run } = useApp();
  const now = useNow();
  const { record } = event;
  const from = record.eventEnd + record.settleDelay;
  const total = revenue.reduce((sum, item) => sum + item.lovelace, 0n);
  const batch = revenue.slice(0, MAX_BATCH);
  return (
    <section className="panel">
      <h2>Ticket money</h2>
      <strong className="amount">{ada(total)}</strong>
      <p>
        {now < from
          ? `It grows as guests check in. You can start the payout on ${moment(from)}.`
          : revenue.length > 0
            ? `Start the payout, and it arrives over ${duration(record.vestingDuration)}.`
            : "Nothing to pay out right now."}
      </p>
      {now >= from && revenue.length > 0 && (
        <button
          type="button"
          className="primary"
          onClick={() =>
            run(
              "Starting your payout",
              (chain, { api }) => chain.seatlockFor(api).settle(event, batch),
              "Your payout has started. Withdraw it from the Hosting page.",
            )
          }
        >
          Pay out {plural(batch.length, "ticket")}
          {revenue.length > batch.length && ` of ${revenue.length}`}
        </button>
      )}
      <p className="quiet">
        Payouts appear on your <a href={href.hosting}>Hosting</a> page.
      </p>
    </section>
  );
}
