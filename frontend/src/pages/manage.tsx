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

import { Field, focusProblem, ImageFields } from "../components/form";
import { LocationField } from "../components/location-field";
import { Check, Copy, Qr, Share } from "../components/ui";
import { useApp, useChain, useNow } from "../lib/app";
import { download, fileName } from "../lib/calendar";
import { type EventView, loadEvent } from "../lib/data";
import { ada, duration, moment, plural, shorten, span } from "../lib/format";
import { type Guard, text, webAddress } from "../lib/input";
import { attendanceNeeded, decisionEnd, moneyOf, phaseLabel, phaseOf, reviewEnd } from "../lib/phase";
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
  const { event, valid, revenue } = view;
  const { record, eventId } = event;
  const phase = phaseOf(record, now);
  const money = moneyOf(record, now);
  const isPaid = record.ticketPrice > 0n;
  const isOn = phase === "open" || phase === "checkin";
  const isActive = record.status === "active";
  const stats: [string, string][] = [
    ["Guests", `${record.guests.length.toLocaleString()} of ${record.capacity.toLocaleString()}`],
  ];
  if (phase !== "open") {
    stats.push([phase === "checkin" ? "Not checked in yet" : "No-shows to collect", valid.length.toLocaleString()]);
  }
  if (!isPaid) stats.push(["Deposits held", ada(seatPrice(record) * BigInt(valid.length))]);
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
          {isActive && !isOn && <GettingPaid view={view} />}
          {money === "confirmed" && <Collect view={view} />}
          {money === "confirmed" && isPaid && <TicketMoney view={view} />}
          {phase === "checkin" && <Door view={view} />}
          {isOn && <Invite view={view} />}
          {phase === "open" && <Door view={view} />}
          {money === "refunding" && (
            <section className="panel">
              <h2>{record.status === "cancelled" ? "Cancelled" : "Not confirmed in time"}</h2>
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
        {isActive && (
          <div>
            {isOn && <Guests view={view} />}
            <Leaving view={view} />
            <EditDetails
              key={`${event.info?.input.txHash}${Object.keys(view.details).length}`}
              view={view}
            />
            <Cancel view={view} />
          </div>
        )}
      </div>
    </main>
  );
}

/**
 * After check-in: the money waits for guests' reports, then the event
 * confirms itself if 60% came and nobody reported a problem. Else the admin
 * decides.
 */
function GettingPaid({ view: { event } }: { view: EventView }) {
  const { run } = useApp();
  const now = useNow();
  const { record } = event;
  const money = moneyOf(record, now);
  const attendance = useChain(`attendance:${event.eventId}:${event.utxo.input.txHash}`, async (chain) =>
    (await chain.seatlockFor().listAttendance(event)).length,
  );
  const needed = attendanceNeeded(record.guests.length);
  const came = attendance.data;
  const isEnough = came !== undefined && came >= needed;
  const reported = record.reports.length > 0;
  const needsAdmin = reported || (came !== undefined && !isEnough);
  return (
    <section className="panel">
      <h2>Getting paid</h2>
      <ol className="timeline">
        <li className="done">Check-in closed {moment(record.claimDeadline)}.</li>
        <li className={money === "review" ? "now" : "done"}>
          Guests can report a problem until {moment(reviewEnd(record))}.
        </li>
        <li className={money === "deciding" ? "now" : undefined}>
          Confirmed by {moment(decisionEnd(record))}, or everyone is refunded.
        </li>
      </ol>
      <ul className="facts">
        <li>
          {came === undefined
            ? "Counting badges…"
            : `${came} of ${plural(record.guests.length, "guest")} checked in. ${needed} needed (60%).`}
        </li>
        <li>{reported ? `${plural(record.reports.length, "guest")} reported a problem.` : "No problems reported."}</li>
      </ul>
      {needsAdmin ? (
        <p className="notice">
          {reported ? "A guest reported a problem" : "Fewer than 60% of guests checked in"}, so the
          SeatLock admin decides. Show that your event happened: add a note and photo link in the
          details below. The admin approves or refunds everyone by {moment(decisionEnd(record))}.
        </p>
      ) : money === "review" ? (
        <p>Nothing to do yet. Come back after {moment(reviewEnd(record))} to confirm the event.</p>
      ) : (
        money === "deciding" && (
          <button
            type="button"
            className="primary"
            disabled={!isEnough}
            onClick={() =>
              run(
                "Confirming the event",
                (chain, { api }) => chain.seatlockFor(api).confirm(event),
                "Confirmed. You can now collect your money.",
              )
            }
          >
            Confirm the event and unlock my money
          </button>
        )
      )}
    </section>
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
            <a className="button" href={href.screen(eventId)}>
              Show door screen
            </a>
            <Copy text={link(href.doorKey(eventId, key))}>Copy staff link</Copy>
          </div>
          <p className="quiet">
            The door screen shows a code that changes every 15 seconds. Guests scan it and confirm
            with their own wallet: useful when the queue is long. Put it on a tablet or laptop at
            the door. A photo of it stops working within two minutes.
          </p>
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

/** Guests who gave up their seat, and why. */
function Leaving({ view: { event } }: { view: EventView }) {
  const { data } = useChain(`leaving:${event.eventId}:${event.utxo.input.txHash}`, (chain) =>
    chain.seatlockFor().listLeaving(event),
  );
  if (!data || data.length === 0) return null;
  return (
    <section className="panel">
      <h2>Gave up their seat</h2>
      <p>
        {plural(data.length, "guest")} left, and got their money back. Their seats are free for
        others.
      </p>
      <ul className="reasons">
        {data.map(({ txHash, reason }) => (
          <li key={txHash}>“{reason}”</li>
        ))}
      </ul>
    </section>
  );
}

type Draft = {
  form: {
    host: string;
    description: string;
    link: string;
    image: string;
    badgeImage: boolean;
    unlisted: boolean;
  };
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
    image: details.image ?? "",
    badgeImage: details.badgeImage ?? false,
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
    const web = (typed: string) => {
      const url = typed.trim();
      return url && !/^[a-z]+:/i.test(url) ? `https://${url}` : url;
    };
    const url = web(form.link);
    const image = web(form.image);
    const next: EventDetails = {
      ...details,
      host: form.host.trim() || undefined,
      description: form.description.trim() || undefined,
      ...whereDetails(where),
      link: url || undefined,
      image: image || undefined,
      badgeImage: (image && form.badgeImage) || undefined,
      unlisted: form.unlisted || undefined,
    };
    const found: typeof problems = {};
    for (const field of ["host", "description", "link", "image"] as const) {
      const [problem] = detailsProblems({ [field]: next[field] });
      if (problem) found[field] = problem;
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
    id: "host" | "description" | "link" | "image",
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
      <p>
        Change the description, place or picture. The date, price and guest limit are fixed. After
        the event, add a note and photos here to show it happened.
      </p>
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
          <ImageFields
            image={field("image", "Picture of the event (link)", webAddress(DETAILS_LIMITS.image), {
              input: { inputMode: "url", placeholder: "https://" },
            })}
            badgeImage={form.badgeImage}
            setBadgeImage={(badgeImage) => setForm((f) => ({ ...f, badgeImage }))}
            hasImage={form.image.trim() !== ""}
          />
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
        Not going ahead, or it didn’t happen? Cancel here, so your guests get all their money back.
        Telling them isn’t enough. You can cancel until the event is confirmed.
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
      <h2>{event.record.ticketPrice > 0n ? "No-shows" : "Missed deposits"}</h2>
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
          ? `You can start the payout on ${moment(from)}.`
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

