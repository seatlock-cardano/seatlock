import { DEFAULT_TERMS, MAX_NAME_BYTES, newScannerKey } from "seatlock-off-chain";
import { type FormEvent, useState } from "react";

import { Ticket } from "../components/ui";
import { useApp } from "../lib/app";
import { ada, duration, parseAda, percent, span, toInput } from "../lib/format";
import { go, href } from "../lib/routes";
import { doorKeys } from "../lib/storage";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIN = 2_000_000n;

/** The next day at 14:00. */
function tomorrow(): number {
  const date = new Date(Date.now() + DAY);
  date.setHours(14, 0, 0, 0);
  return date.getTime();
}

export function CreatePage() {
  const { run, wallet, setChoosing } = useApp();
  const [form, setForm] = useState(() => ({
    name: "",
    isPaid: false,
    deposit: "10",
    price: "20",
    start: toInput(tomorrow()),
    end: toInput(tomorrow() + 3 * HOUR),
    deadline: toInput(tomorrow() + 4 * HOUR),
    settleHours: "24",
    vestingDays: "7",
  }));
  const [tried, setTried] = useState(false);
  const set =
    (key: keyof typeof form) =>
    ({ target }: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: target.value }));

  const deposit = parseAda(form.deposit);
  const price = form.isPaid ? parseAda(form.price) : 0n;
  const [start, end, deadline] = [form.start, form.end, form.deadline].map((t) =>
    new Date(t).getTime(),
  ) as [number, number, number];
  const settleDelay = form.isPaid ? Number(form.settleHours) * HOUR : DEFAULT_TERMS.settleDelay;
  const vestingDuration = form.isPaid ? Number(form.vestingDays) * DAY : DEFAULT_TERMS.vestingDuration;
  const name = form.name.trim();

  const problems: Partial<Record<keyof typeof form, string>> = {};
  if (!name) problems.name = "Give your event a name.";
  else if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) problems.name = "That name is too long.";
  if (deposit === null || deposit < MIN) problems.deposit = "Enter at least 2 ADA.";
  if (price === null || (form.isPaid && price < MIN)) problems.price = "Enter at least 2 ADA.";
  if (!(start > Date.now())) problems.start = "Choose a time in the future.";
  if (!(end > start)) problems.end = "It must end after it starts.";
  if (!(deadline > start)) problems.deadline = "Check-in must close after the event starts.";
  if (!(settleDelay >= 0)) problems.settleHours = "Enter 0 or more.";
  if (!(vestingDuration > 0)) problems.vestingDays = "Enter more than 0.";

  const submit = async (submission: FormEvent) => {
    submission.preventDefault();
    setTried(true);
    if (Object.keys(problems).length > 0) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    if (wallet === null) return setChoosing(true);
    const key = newScannerKey();
    let eventId = "";
    const created = await run("Creating your event", async (chain, { api }) => {
      const result = await chain.seatlockFor(api).createEvent({
        name,
        deposit: deposit!,
        ticketPrice: price!,
        eventStart: start,
        eventEnd: end,
        claimDeadline: deadline,
        settleDelay: Math.round(settleDelay),
        vestingDuration: Math.round(vestingDuration),
        scannerKey: key.publicKey,
      });
      eventId = result.eventId;
      // Save the door key before submitting: without it, nobody can check in.
      doorKeys.set(eventId, key.secretKey);
      return result.built;
    });
    if (created) go(href.event(eventId));
  };

  const field = (id: keyof typeof form, label: string, hint?: string, props: object = {}) => {
    const problem = tried ? problems[id] : undefined;
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          value={String(form[id])}
          onChange={set(id)}
          aria-invalid={problem !== undefined}
          aria-describedby={`${id}-hint`}
          {...props}
        />
        <p id={`${id}-hint`} className={problem ? "problem" : "quiet"}>
          {problem ?? hint}
        </p>
      </div>
    );
  };
  const amount = { inputMode: "decimal", autoComplete: "off" };
  const when = { type: "datetime-local" };
  const isDated = end > start;

  return (
    <main>
      <section className="title band">
        <h1>Create an event</h1>
      </section>
      <div className="columns band">
        <form className="main-column" onSubmit={submit} noValidate>
          {field("name", "Event name", undefined, { placeholder: "Cardano Kampala Meetup", autoComplete: "off" })}
          <fieldset>
            <legend>Tickets</legend>
            <label>
              <input type="radio" name="kind" checked={!form.isPaid} onChange={() => setForm((f) => ({ ...f, isPaid: false }))} />
              Free, with a deposit
            </label>
            <label>
              <input type="radio" name="kind" checked={form.isPaid} onChange={() => setForm((f) => ({ ...f, isPaid: true }))} />
              Paid
            </label>
          </fieldset>
          <div className="pair">
            {field("deposit", "Deposit, in ADA", "Returned to everyone who comes.", amount)}
            {form.isPaid && field("price", "Ticket price, in ADA", "Yours, after the event.", amount)}
          </div>
          <div className="pair">
            {field("start", "Starts", "Check-in opens then, and you can no longer cancel.", when)}
            {field("end", "Ends", undefined, when)}
          </div>
          {field("deadline", "Check-in closes", "Anyone not checked in by then loses their deposit.", when)}
          {form.isPaid && (
            <div className="pair">
              {field("settleHours", "Hold ticket money for, in hours", "Counted from the end of the event.", amount)}
              {field("vestingDays", "Then pay it out over, in days", "Attendees see this before they buy.", amount)}
            </div>
          )}
          <button type="submit" className="primary">
            {wallet ? "Create event" : "Connect wallet to create"}
          </button>
          <p className="quiet">These terms can’t be changed afterwards.</p>
        </form>
        <aside>
          <Ticket
            className="preview"
            stub={
              <>
                <strong>{deposit !== null && price !== null ? ada(deposit + price) : "–"}</strong>
                <span>{form.isPaid ? "ticket and deposit" : "refundable deposit"}</span>
              </>
            }
          >
            <small>Your event</small>
            <h3>{name || "Event name"}</h3>
            <p>{isDated ? span(start, end) : "Choose the times"}</p>
          </Ticket>
          <p>
            {form.isPaid
              ? `You receive ticket money and missed deposits, less a ${percent(DEFAULT_TERMS.revenueFeeBps)} fee${vestingDuration > 0 ? `, paid out over ${duration(vestingDuration)}` : ""}.`
              : `You receive the deposits of people who don’t come, less a ${percent(DEFAULT_TERMS.forfeitFeeBps)} fee.`}
          </p>
        </aside>
      </div>
    </main>
  );
}
