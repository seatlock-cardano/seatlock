import { faucetUrl, network, networkName } from "../lib/chain";
import { href } from "../lib/routes";

const QUESTIONS: [string, string][] = [
  [
    "Who holds my deposit?",
    "A contract on Cardano. Neither the organizer nor SeatLock can take it while the event is on. If you come, it goes back to you. If the organizer cancels the event on SeatLock before it starts, so does everything you paid.",
  ],
  [
    "What if I’m late, or my phone dies?",
    "You can check in until the closing time on the event’s page. Door staff can find your seat by wallet address and check you in from their own device.",
  ],
  [
    "Can I change my mind?",
    "Not yet. Once you reserve, you get your deposit back by coming, or if the event is cancelled. Cancelling a reservation is on our list.",
  ],
  [
    "What does SeatLock charge?",
    "Guests pay no fee to SeatLock, only Cardano’s small network fee. From organizers it takes 10% of missed deposits at free events, and 2% of the money from paid ones.",
  ],
  [
    "Can I trust the organizer?",
    "SeatLock doesn’t check who organizers are, and can’t tell if an event really happened. An organizer who never holds it, and never cancels it on SeatLock, gets the deposits and the ticket money of everyone they didn’t check in. Only book with people you trust. Better protection is the next thing we’re working on.",
  ],
  [
    "What can other people see?",
    "Everything about an event is public on Cardano, for good: its name, date, prices, description, place and map pin, the organizer’s wallet address, and each guest’s wallet address, reservation and badge. Editing an event adds a new version, and the old one can still be read. Never put a private address or meeting link in it.",
  ],
  [
    "What stays private?",
    "Your drafts, your door keys and where you are stay in your browser. SeatLock has no database and no accounts, and it never sees your wallet’s recovery phrase. When you search for a place or open a map, OpenStreetMap receives that search and your internet address, as with any website.",
  ],
  [
    "What is the badge?",
    "A token in your wallet that proves you were there. It’s made when you check in, one per guest.",
  ],
];

const PLANS: [string, string][] = [
  ["Invite-only events", "Approve each guest before they can reserve, with a waitlist when it’s full."],
  ["Cancel your reservation", "Get all or part of your deposit back if you tell the organizer in time."],
  ["Reminders", "An email or message before the event, so nobody forgets."],
  ["Protection at paid events", "An organizer’s bond, so a no-show organizer can’t keep ticket money."],
  ["Several kinds of ticket", "Early bird, VIP and student prices at one event."],
  ["Stablecoin prices", "Set a deposit that doesn’t move with the price of ADA."],
  ["Organizer pages", "A profile with past events, so guests know who they’re booking with."],
];

export function HowPage() {
  return (
    <main className="band how" tabIndex={-1}>
      <h1>How it works</h1>
      <p className="lede">
        Free events lose a lot of seats to people who sign up and don’t come. SeatLock asks each guest
        for a small deposit, and gives it back when they arrive.
      </p>

      <div className="two">
        <section className="panel">
          <h2>If you’re going</h2>
          <ol className="numbered">
            <li>
              <strong>Reserve.</strong> Pick an event and pay the deposit from your wallet.
            </li>
            <li>
              <strong>Come.</strong> Show the QR code on your ticket at the door.
            </li>
            <li>
              <strong>Get it back.</strong> Scan the code the door shows you. Your deposit returns with a
              badge.
            </li>
          </ol>
          <a className="button primary" href={href.home}>
            Find an event
          </a>
        </section>
        <section className="panel">
          <h2>If you’re hosting</h2>
          <ol className="numbered">
            <li>
              <strong>Create.</strong> Set the date and the deposit. You can charge for tickets too.
            </li>
            <li>
              <strong>Share.</strong> Send your guests the link.
            </li>
            <li>
              <strong>Scan.</strong> Any phone or laptop with a camera can check people in.
            </li>
          </ol>
          <a className="button primary" href={href.create}>
            Create an event
          </a>
        </section>
      </div>

      <section>
        <h2>What you need</h2>
        <p>
          A Cardano wallet such as{" "}
          <a href="https://www.lace.io" target="_blank" rel="noreferrer">
            Lace
          </a>{" "}
          or{" "}
          <a href="https://eternl.io" target="_blank" rel="noreferrer">
            Eternl
          </a>
          , and some ADA.
          {network !== "mainnet" && (
            <>
              {" "}
              SeatLock is on {networkName.toLowerCase()} for now, so the ADA is free and worth nothing.{" "}
              {faucetUrl && (
                <a href={faucetUrl} target="_blank" rel="noreferrer">
                  Get some
                </a>
              )}
            </>
          )}
        </p>
      </section>

      <section>
        <h2>Who can see an event</h2>
        <dl>
          <div>
            <dt>Public</dt>
            <dd>Listed on SeatLock. Anyone can find it and come.</dd>
          </div>
          <div>
            <dt>Unlisted</dt>
            <dd>
              Not listed. Anyone with the link can come. It’s still visible on the blockchain, so it
              isn’t secret.
            </dd>
          </div>
          <div>
            <dt>
              Invite only <span className="tag">Planned</span>
            </dt>
            <dd>The organizer approves each guest.</dd>
          </div>
        </dl>
      </section>

      <section>
        <h2>Questions</h2>
        <div className="questions">
          {QUESTIONS.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section>
        <h2>What’s next</h2>
        <p>What we’d like to build, depending on funding and what people ask for.</p>
        <dl>
          {PLANS.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}
