import {
  DEFAULT_TERMS,
  DETAILS_LIMITS,
  detailsProblems,
  type EventDetails,
  MAX_CAPACITY,
  MAX_NAME_BYTES,
  newScannerKey,
} from "seatlock-off-chain";
import { type FormEvent, useEffect, useRef, useState } from "react";

import { COVERS, Cover } from "../components/event-card";
import { Choice, Field, focusProblem, ImageFields } from "../components/form";
import { LocationField } from "../components/location-field";
import { Icon } from "../components/ui";
import { useApp } from "../lib/app";
import { ada, adaUnit, clock, duration, moment, parseAda, percent, span, toInput } from "../lib/format";
import { bytesIn, decimal, text, webAddress, wholeNumber } from "../lib/input";
import { go, href } from "../lib/routes";
import { doorKeys } from "../lib/door";
import { storage } from "../lib/storage";
import { NOWHERE, placeOf, savedWhere, type Where, whereDetails, whereProblem } from "../lib/where";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIN = 2_000_000n;

const STEPS = ["About", "Place", "Date", "Tickets", "Review"] as const;

type Form = {
  name: string;
  host: string;
  description: string;
  where: Where;
  link: string;
  image: string;
  badgeImage: boolean;
  cover: number;
  start: string;
  end: string;
  /** Hours after the end that check-in closes, or "custom". */
  closes: string;
  deadline: string;
  kind: "free" | "paid";
  deposit: string;
  price: string;
  capacity: string;
  visibility: "public" | "unlisted";
  vestingDays: string;
};
type FieldId = keyof Form;

function blank(): Form {
  const date = new Date(Date.now() + 7 * DAY);
  date.setHours(14, 0, 0, 0);
  const start = date.getTime();
  return {
    name: "",
    host: "",
    description: "",
    where: NOWHERE,
    link: "",
    image: "",
    badgeImage: false,
    cover: 0,
    start: toInput(start),
    end: toInput(start + 3 * HOUR),
    closes: "1",
    deadline: toInput(start + 4 * HOUR),
    kind: "free",
    deposit: "10",
    price: "20",
    capacity: String(MAX_CAPACITY),
    visibility: "public",
    vestingDays: "7",
  };
}

/** The event being written, kept in case the page closes. */
function savedForm(): Form {
  const fresh = blank();
  try {
    const saved = JSON.parse(storage.get("draft") ?? "{}") as Record<string, unknown>;
    for (const key of Object.keys(fresh) as FieldId[]) {
      if (key === "where") fresh.where = savedWhere(saved.where);
      else if (typeof saved[key] === typeof fresh[key]) (fresh as Record<string, unknown>)[key] = saved[key];
    }
  } catch {
    // Start again.
  }
  return fresh;
}

const tooLong = (value: string, limit: number) => bytesIn(value.trim()) > limit;

/** Dates further off than this are a slip of the keyboard. */
const farthest = () => Date.now() + 5 * 365 * DAY;

/** The form as an event, with what is wrong with it. */
function read(form: Form) {
  const isPaid = form.kind === "paid";
  // A paid event takes no deposit: a guest who doesn't come loses the ticket.
  const deposit = isPaid ? 0n : parseAda(form.deposit);
  const price = isPaid ? parseAda(form.price) : 0n;
  const start = new Date(form.start).getTime();
  const end = new Date(form.end).getTime();
  const deadline =
    form.closes === "custom" ? new Date(form.deadline).getTime() : end + Number(form.closes) * HOUR;
  // Nothing is paid before the review period ends, a day after check-in closes.
  const settleDelay = DEFAULT_TERMS.settleDelay;
  const vestingDuration = isPaid
    ? Math.round(Number(form.vestingDays) * DAY)
    : DEFAULT_TERMS.vestingDuration;
  const capacity = Number(form.capacity);
  const name = form.name.trim();
  const web = (typed: string) => {
    const url = typed.trim();
    return url && !/^[a-z]+:/i.test(url) ? `https://${url}` : url;
  };
  const link = web(form.link);
  const image = web(form.image);
  const details: EventDetails = {
    description: form.description.trim() || undefined,
    host: form.host.trim() || undefined,
    ...whereDetails(form.where),
    link: link || undefined,
    cover: form.cover || undefined,
    image: image || undefined,
    badgeImage: (image && form.badgeImage) || undefined,
    unlisted: form.visibility === "unlisted" || undefined,
  };

  const problems: Partial<Record<FieldId, string>> = {};
  if (!name) problems.name = "Give your event a name.";
  else if (tooLong(name, MAX_NAME_BYTES)) problems.name = "That name is too long.";
  else if (/[\p{Cc}\p{Cf}]/u.test(name)) problems.name = "Use plain text, without hidden characters.";
  for (const field of ["host", "description"] as const) {
    if (tooLong(form[field], DETAILS_LIMITS[field])) problems[field] = "That is too long.";
  }
  if (detailsProblems({ link: details.link }).length > 0) problems.link = "That isn’t a web address.";
  if (detailsProblems({ image: details.image }).length > 0) problems.image = "That isn’t a web address.";
  problems.where = whereProblem(form.where);
  if (!(start > Date.now())) problems.start = "Choose a time in the future.";
  else if (start > farthest()) problems.start = "Choose a time in the next five years.";
  if (!(end > start)) problems.end = "It must end after it starts.";
  else if (end > start + 366 * DAY) problems.end = "An event can last a year at most.";
  if (form.closes === "custom" && !(deadline > start)) {
    problems.deadline = "Check-in must close after the event starts.";
  } else if (form.closes === "custom" && deadline > start + 2 * 366 * DAY) {
    problems.deadline = "That is too long after the event.";
  }
  if (!isPaid && (deposit === null || deposit < MIN)) problems.deposit = `Enter at least 2 ${adaUnit}.`;
  if (price === null || (isPaid && price < MIN)) problems.price = `Enter at least 2 ${adaUnit}.`;
  if (!(Number.isInteger(capacity) && capacity >= 1 && capacity <= MAX_CAPACITY)) {
    problems.capacity = `Enter 1 to ${MAX_CAPACITY}.`;
  }
  if (!(vestingDuration > 0 && vestingDuration <= 366 * DAY)) {
    problems.vestingDays = "Enter more than 0, and 365 at most.";
  }
  return {
    isPaid,
    deposit: deposit ?? 0n,
    price: price ?? 0n,
    start,
    end,
    deadline,
    settleDelay,
    vestingDuration,
    capacity,
    name,
    details,
    problems,
  };
}

const FIELDS: FieldId[][] = [
  ["name", "host", "description", "link", "image"],
  ["where"],
  ["start", "end", "deadline"],
  ["deposit", "price", "capacity", "vestingDays"],
  [],
];

export function CreatePage() {
  const { run, wallet, setChoosing } = useApp();
  const [form, setForm] = useState(savedForm);
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState(false);
  const published = useRef(false);
  const event = read(form);
  const { problems } = event;

  useEffect(() => {
    if (!published.current) storage.set("draft", JSON.stringify(form));
  }, [form]);

  const set = <K extends FieldId>(key: K, value: Form[K]) =>
    setForm((f) => {
      const next = { ...f, [key]: value };
      // Moving the start moves the end with it.
      if (key === "start") {
        const by = new Date(next.start).getTime() - new Date(f.start).getTime();
        if (Number.isFinite(by)) {
          next.end = toInput(new Date(f.end).getTime() + by);
          next.deadline = toInput(new Date(f.deadline).getTime() + by);
        }
      }
      return next;
    });

  /** Show a step. Going forward stops at the first one with a problem. */
  const show = (target: number) => {
    for (let n = 0; n < target; n++) {
      if (FIELDS[n]!.some((field) => problems[field])) {
        setStep(n);
        setTried(true);
        return focusProblem();
      }
    }
    setTried(false);
    setStep(target);
    scrollTo(0, 0);
  };

  const submit = async (submission: FormEvent) => {
    submission.preventDefault();
    if (step < STEPS.length - 1) return show(step + 1);
    // Time passes while someone is on the last step.
    const stale = FIELDS.findIndex((fields) => fields.some((field) => problems[field]));
    if (stale >= 0) return show(STEPS.length - 1);
    if (wallet === null) return setChoosing(true);
    const key = newScannerKey();
    let eventId = "";
    const created = await run(
      "Publishing your event",
      async (chain, { api }) => {
        const result = await chain.seatlockFor(api).createEvent({
          name: event.name,
          deposit: event.deposit,
          ticketPrice: event.price,
          eventStart: event.start,
          eventEnd: event.end,
          claimDeadline: event.deadline,
          settleDelay: event.settleDelay,
          vestingDuration: event.vestingDuration,
          capacity: event.capacity,
          scannerKey: key.publicKey,
          details: event.details,
        });
        eventId = result.eventId;
        // Save the door key before submitting: without it, nobody can check in.
        doorKeys.add(eventId, key.secretKey);
        return result.built;
      },
      null,
    );
    if (created) {
      published.current = true;
      storage.remove("draft");
      go(href.created(eventId));
    }
  };

  const field = (id: Exclude<FieldId, "cover" | "where" | "badgeImage">, label: string, more: Partial<Parameters<typeof Field>[0]> = {}) => (
    <Field
      id={id}
      label={label}
      value={form[id]}
      onChange={(value) => set(id, value as never)}
      problem={problems[id]}
      tried={tried}
      {...more}
    />
  );
  const whereText =
    event.details.online && event.details.place
      ? `Online: ${event.details.place}`
      : (placeOf(event.details) ?? "Pin on the map");
  const amount = { inputMode: "decimal", autoComplete: "off" };
  const when = { type: "datetime-local", min: toInput(Date.now()), max: toInput(farthest() + 366 * DAY) };

  return (
    <main className="band create" tabIndex={-1}>
      <h1>Create an event</h1>
      <ol className="stepper">
        {STEPS.map((name, n) => (
          <li key={name} className={n < step ? "past" : n === step ? "now" : ""}>
            <button type="button" onClick={() => show(n)} aria-current={n === step ? "step" : undefined}>
              <span>{n + 1}</span> {name}
            </button>
          </li>
        ))}
      </ol>
      <div className="columns">
        <form onSubmit={submit} noValidate className="panel">
          {step === 0 && (
            <>
              {field("name", "Event name", {
                input: { placeholder: "Cardano Kampala Meetup", autoComplete: "off" },
                guard: text(MAX_NAME_BYTES),
                limit: MAX_NAME_BYTES,
              })}
              {field("host", "Hosted by", {
                optional: true,
                input: { placeholder: "You, or your group" },
                guard: text(DETAILS_LIMITS.host),
                limit: DETAILS_LIMITS.host,
              })}
              {field("description", "What is it about?", {
                optional: true,
                rows: 5,
                hint: "What will happen, who it’s for, what to bring.",
                guard: text(DETAILS_LIMITS.description, { lines: true }),
                limit: DETAILS_LIMITS.description,
              })}
              {field("link", "Web page", {
                optional: true,
                input: { placeholder: "https://", inputMode: "url" },
                guard: webAddress(DETAILS_LIMITS.link),
              })}
              <ImageFields
                image={field("image", "Picture of the event (link)", {
                  optional: true,
                  input: { placeholder: "https://", inputMode: "url" },
                  guard: webAddress(DETAILS_LIMITS.image),
                  hint: "Put the picture online, then paste its link. Without one, guests see a cover color.",
                })}
                badgeImage={form.badgeImage}
                setBadgeImage={(on) => set("badgeImage", on)}
                hasImage={form.image.trim() !== ""}
              />
              <fieldset className="swatches">
                <legend>Cover color</legend>
                {COVERS.map((name, n) => (
                  <label key={name} title={name}>
                    <input
                      type="radio"
                      name="cover"
                      aria-label={name}
                      checked={form.cover === n}
                      onChange={() => set("cover", n)}
                    />
                    <span className={`cover-${n}`} />
                  </label>
                ))}
              </fieldset>
            </>
          )}

          {step === 1 && (
            <LocationField
              value={form.where}
              onChange={(update) => setForm((f) => ({ ...f, where: update(f.where) }))}
              tried={tried}
            />
          )}

          {step === 2 && (
            <>
              <div className="pair">
                {field("start", "Starts", { input: when })}
                {field("end", "Ends", { input: when })}
              </div>
              <div className="field">
                <label htmlFor="closes">Check-in closes</label>
                <select id="closes" value={form.closes} onChange={({ target }) => set("closes", target.value)}>
                  <option value="0">When the event ends</option>
                  <option value="1">1 hour after it ends</option>
                  <option value="3">3 hours after it ends</option>
                  <option value="custom">At another time</option>
                </select>
              </div>
              {form.closes === "custom" && field("deadline", "Closing time", { input: when })}
              <div className="notice">
                <p>
                  Check-in opens when the event starts. Anyone who hasn’t checked in by{" "}
                  <strong>{Number.isFinite(event.deadline) ? moment(event.deadline) : "closing time"}</strong>{" "}
                  loses their {form.kind === "paid" ? "ticket" : "deposit"}. You’re paid a day later at
                  the earliest, if at least 60% of guests checked in and nobody reported a problem.
                </p>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <Choice
                legend="What does it cost to come?"
                name="kind"
                value={form.kind}
                onChange={(kind) => set("kind", kind)}
                options={[
                  { value: "free", title: "Free", text: "Guests leave a deposit and get it all back when they come." },
                  { value: "paid", title: "Paid", text: "Guests buy a ticket. If they don’t come, they lose it." },
                ]}
              />
              {form.kind === "free" && <div className="field">
                {field("deposit", "Deposit per guest", {
                  input: amount,
                  guard: decimal(),
                  unit: adaUnit,
                  hint: "Enough that people think twice about not coming.",
                })}
                <div className="chips">
                  {["5", "10", "25", "50"].map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={form.deposit === value}
                      onClick={() => set("deposit", value)}
                    >
                      {value} {adaUnit}
                    </button>
                  ))}
                </div>
              </div>}
              {form.kind === "paid" &&
                field("price", "Ticket price", { input: amount, guard: decimal(), unit: adaUnit, hint: "Yours, once the event is confirmed." })}
              {field("capacity", "Guest limit", {
                input: { inputMode: "numeric" },
                guard: wholeNumber(),
                hint: `Up to ${MAX_CAPACITY}. One seat per wallet. Registration stops when it’s full, or when check-in closes.`,
              })}
              <Choice
                legend="Who can find it?"
                name="visibility"
                value={form.visibility}
                onChange={(visibility) => set("visibility", visibility as Form["visibility"])}
                options={[
                  { value: "public", title: "Public", text: "Listed on SeatLock for anyone to find." },
                  { value: "unlisted", title: "Unlisted", text: "Not listed. Anyone with the link can come." },
                  {
                    value: "invite" as Form["visibility"],
                    title: "Invite only",
                    text: "You approve each guest before they can reserve.",
                    later: true,
                  },
                ]}
              />
              {form.visibility === "unlisted" && (
                <p className="quiet">
                  Like everything on Cardano, an unlisted event can still be found on the blockchain.
                  Don’t put anything secret in it.
                </p>
              )}
              {form.kind === "paid" && (
                <details open={tried && Boolean(problems.vestingDays)}>
                  <summary>When you’re paid</summary>
                  <p className="quiet">
                    Waiting protects your guests, and they see this before they buy. Most organizers
                    can leave it as it is.
                  </p>
                  {field("vestingDays", "Pay out over", { input: amount, guard: decimal(2, 3), unit: "days" })}
                </details>
              )}
            </>
          )}

          {step === 4 && (
            <>
              <h2>Check it over</h2>
              <p>The date, price and guest limit can’t be changed after you publish.</p>
              <dl>
                {(
                  [
                    ["Name", event.name, 0],
                    ["Where", whereText, 1],
                    ["When", Number.isFinite(event.end) ? span(event.start, event.end) : "", 2],
                    ["Check-in closes", Number.isFinite(event.deadline) ? moment(event.deadline) : "", 2],
                    ["Ticket", event.isPaid ? ada(event.price) : "Free", 3],
                    ...(event.isPaid ? [] : [["Deposit", ada(event.deposit), 3]]),
                    ["Guest limit", Number.isFinite(event.capacity) ? event.capacity.toLocaleString() : "", 3],
                    ["Visibility", form.visibility === "unlisted" ? "Unlisted" : "Public", 3],
                  ] as [string, string, number][]
                ).map(([name, value, at]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                    <button type="button" className="text" onClick={() => show(at)} aria-label={`Change ${name.toLowerCase()}`}>
                      Change
                    </button>
                  </div>
                ))}
              </dl>
              <h3>What you earn</h3>
              <p>
                {event.isPaid
                  ? `Ticket money, less a ${percent(DEFAULT_TERMS.revenueFeeBps)} fee, paid out over ${duration(event.vestingDuration)}.`
                  : `The deposits of people who don’t come, less a ${percent(DEFAULT_TERMS.forfeitFeeBps)} fee.`}
              </p>
              <h3>No proof, no money</h3>
              <p>
                The money waits until a day after check-in closes, so guests can report a problem.
                Then you’re paid if at least 60% of guests checked in and nobody reported one.
                Otherwise the SeatLock admin looks at what you show and decides. With no decision in
                a week, guests get their money back.
              </p>
              <h3>If your plans change</h3>
              <p>
                Cancel it here, any time until it’s confirmed. That is the only way your guests get
                their money back: telling them isn’t enough.
              </p>
              <h3>What publishing costs</h3>
              <p>
                About 2.5 {adaUnit}. Around 2 {adaUnit} stays with the event’s record on Cardano for good, and the
                rest is the network fee.
              </p>
            </>
          )}

          <div className="form-foot">
            {step > 0 && (
              <button type="button" onClick={() => show(step - 1)}>
                Back
              </button>
            )}
            <button type="submit" className="primary">
              {step < STEPS.length - 1 ? "Continue" : wallet ? "Publish event" : "Connect wallet to publish"}
            </button>
          </div>
        </form>

        <aside className="preview">
          <p className="quiet">How guests will see it</p>
          <div className="card event-card" aria-hidden="true">
            <div className="card-cover">
              <Cover seed={event.name || "seatlock"} color={form.cover} image={event.details.image} />
            </div>
            <div className="card-body">
              <p className="when">
                {Number.isFinite(event.start) ? `${span(event.start, event.start).split(",")[0]}, ${clock(event.start)}` : "Date"}
              </p>
              <h3>{event.name || "Event name"}</h3>
              {placeOf(event.details) && (
                <p className="meta">
                  <Icon name={event.details.online ? "online" : "pin"} size={18} />{" "}
                  <span>{placeOf(event.details)}</span>
                </p>
              )}
              <p className="card-foot">
                <span>
                  <strong>{event.isPaid ? `${ada(event.price)} ticket` : "Free"}</strong>
                  {!event.isPaid && <span className="quiet">{ada(event.deposit)} deposit</span>}
                </span>
              </p>
            </div>
          </div>
          <p className="quiet">Your draft is saved in this browser.</p>
        </aside>
      </div>
    </main>
  );
}
