# Hackathon submission

The text submitted to the Cardano DevX Hackathon, December 2026.

**Project name:** SeatLock

**Tagline:** Lock a deposit. Show up. Get it back. Event deposits and ticket escrow on Cardano.

## Short description

SeatLock makes people turn up to events. Each reservation locks ADA in a Cardano
contract. Guests who check in get their deposit back plus a badge NFT as proof of
attendance. Hosts are paid for no-shows and ticket sales only once the event is
shown to have happened. It's live on preprod at seatlock.site.

## Full description

### The problem

About 28% of people who register for a free event don't come, because missing it
costs them nothing. Hosts pay for food, chairs and rooms for empty seats, and turn
away people who would have come. Paid events have the opposite problem: ticket
money reaches the host before the event, and buyers can only hope for a refund if
it falls through. Most Cardano meetups, workshops and hackathons are free and
funded by grants, Catalyst or sponsors, so they feel this the most.

### The solution

In SeatLock every reservation is a seat: ADA locked in a contract and released by
what happens at the event.

- A guest who checks in gets their deposit back, plus a badge NFT that proves they came.
- A guest who doesn't come loses the deposit to the host, less a 10% fee. For paid
  events, the ticket becomes revenue.
- A guest who gives up their seat a day ahead gets everything back and tells the host why.
- If the event is cancelled, rejected or never confirmed, everyone is refunded by the contract.

### No proof, no money

The host receives nothing until the event is confirmed. An event confirms itself
24 hours after check-in closes if at least 60% of guests checked in and no guest
reported a problem. Otherwise an admin decides within 7 days, and if nobody decides
in time, everyone is refunded. The admin can confirm or refund an event but can
never take the money. Paid revenue is settled with a 2% platform fee, and the rest
vests to the host over 7 days.

### How it's built

- **Validators:** three, written in Aiken (Plutus V3). `event_nft` mints each
  event's record, `event` keeps the guest list and the event's status, and `vault`
  holds every seat and pays out only as that record allows. Each seat is its own
  UTxO, so a queue of guests at the door can check in at the same time.
- **Transactions:** built off-chain with MeshJS, both as a library and as a
  command line tool.
- **Web app:** React. It works with CIP-30 wallets such as Lace and Eternl, and
  reads the chain through Koios.
- **Door check-in:** hosts scan tickets from any phone, or show a door screen with
  a code that changes every 15 seconds.
- **Badges:** native tokens with CIP-25 metadata, which any wallet can show and
  anyone can check on chain.

### Cardano developer tools used

- The project was scaffolded with cardano-init.
- The emergency pause and the host's vesting come from IOG's contracts-library.
- Yaci DevKit runs the end-to-end tests: whole events on a local devnet.
- [`spec/seatlock.md`](../spec/seatlock.md) specifies every validator, transaction
  and invariant, along with known limitations.

### Status

SeatLock is live on preprod at https://seatlock.site, with real community events
already listed. It hasn't been audited. Fees in our preprod tests were 0.33–0.50
ADA per transaction.

### What's next

Deposits in Cardano stablecoins, check-in-only events with badges and no deposit,
invite-only events with a waitlist, and a wider panel of judges in place of a
single admin. See the [roadmap](roadmap.md).

## Links

- Live app: https://seatlock.site
- Code: https://github.com/seatlock-cardano/seatlock
- Release submitted (v0.1.0): https://github.com/seatlock-cardano/seatlock/releases/tag/v0.1.0
- Video (4 min): https://youtu.be/OtYemRcDA9k
- Pitch: https://github.com/seatlock-cardano/seatlock/blob/master/docs/pitch.pdf
- Specification: https://github.com/seatlock-cardano/seatlock/blob/master/spec/seatlock.md

## Team

@Mechack08, Olivier Mwatsimulamo (@mwatsimulamo), Martin Musagara (@MartinMus)
