import { faucetUrl, network, networkName } from "../lib/chain";
import { adaUnit } from "../lib/format";
import { href } from "../lib/routes";

const QUESTIONS: [string, string][] = [
  [
    "Who holds my deposit?",
    "A contract on Cardano. Neither the organizer nor SeatLock can take it. If you come, it goes back to you. If the event is cancelled, or never confirmed, so does everything you paid.",
  ],
  [
    "What if I’m late, or my phone dies?",
    "You can check in until the closing time on the event’s page. Door staff can find your seat by wallet address, or you can scan the door’s screen and confirm with your wallet.",
  ],
  [
    "Can I change my mind?",
    "Yes, until a day before the event. Give up your seat from your ticket, and say why: you get everything back, and the host can offer the seat to someone else. Your reason is public on Cardano, so keep it short and nothing private.",
  ],
  [
    "What does SeatLock charge?",
    "Guests pay no fee to SeatLock, only Cardano’s small network fee. From organizers it takes 10% of missed deposits at free events, and 2% of the money from paid ones.",
  ],
  [
    "Can I trust the organizer?",
    "SeatLock doesn’t check who organizers are, so book events from people you trust. It does protect you: no proof, no money. An organizer is paid only a day after check-in closes, if no guest reported a problem and at least 60% of guests checked in. Otherwise the SeatLock admin decides, and if nobody decides within a week, everyone gets their money back.",
  ],
  [
    "What can’t SeatLock prevent?",
    "An organizer could register friends’ wallets and check them in to reach 60%. One seat per wallet makes that cost more, not impossible. The admin can approve or reject an event, but can never take the money. These limits are open, and we welcome ideas to close them.",
  ],
  [
    "How do I report a problem?",
    "On the event’s page, until a day after check-in closes. Your report is public on Cardano, and stops the organizer being paid until the admin decides.",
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
    "A token in your wallet that proves you were there. It’s made when you check in, one per guest. It shows the SeatLock logo, or the event’s picture if the organizer chose it. Badges are also how the event proves it happened.",
  ],
];

const PLANS: [string, string][] = [
  ["Invite-only events", "Approve each guest before they can reserve, with a waitlist when it’s full."],
  ["Reminders and feedback", "An optional email, for a reminder before the event and feedback after."],
  ["Organizer bonds", `An organizer stakes ${adaUnit} they lose if the event didn’t happen.`],
  ["A wider panel of judges", "Several people, not one admin, decide the events that can’t prove themselves."],
  ["Picture uploads", "Upload an event picture instead of pasting a link."],
  ["Several kinds of ticket", "Early bird, VIP and student prices at one event."],
  ["Stablecoin prices", `Set a deposit that doesn’t move with the price of ${adaUnit}.`],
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
              <strong>Reserve.</strong> Pick an event and pay from your wallet: a deposit, or a ticket.
            </li>
            <li>
              <strong>Come.</strong> Show the QR code on your ticket at the door.
            </li>
            <li>
              <strong>Check in.</strong> Scan the code the door shows you, and confirm with your wallet.
              You get a badge, and your deposit back.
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
              <strong>Create.</strong> Set the date, the guest limit, and a deposit or a ticket price.
            </li>
            <li>
              <strong>Share.</strong> Send your guests the link.
            </li>
            <li>
              <strong>Scan.</strong> Any phone or laptop with a camera can check people in. Or show the
              door screen, and guests check themselves in.
            </li>
            <li>
              <strong>Get paid.</strong> A day after check-in closes, if 60% came and nobody reported
              a problem.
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
          , and some {adaUnit}.
          {network !== "mainnet" && (
            <>
              {" "}
              SeatLock is on {networkName.toLowerCase()} for now, so the {adaUnit} is free and worth nothing.{" "}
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
