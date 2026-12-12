# Roadmap

What SeatLock does today, how it compares, and what we would build next. Nothing
under *Next* is promised: the order depends on funding and on what people ask
for.

## Today

| Area | What works |
|---|---|
| **Kinds of event** | Free with a deposit, or paid with a ticket price |
| **Visibility** | Public (listed), or unlisted (by link only) |
| **Places** | In person with a map and directions, or online; search by city, country or distance, nearest first |
| **Event page** | Description, host, place, web page, cover color or picture, calendar file, share link |
| **Guest limit** | Up to 60 guests, kept by the contract; reservations stop when the event starts |
| **Door** | Camera scanner on any phone or laptop, several devices, replaceable door key, or a door screen guests scan |
| **Proof of attendance** | A badge NFT, made at check-in |
| **Money** | Deposit returned at check-in, full refund if cancelled, ticket money released over time |
| **No proof, no money** | The host is paid only after a 24-hour report window, with 60% of guests checked in, or an admin decision; otherwise everyone is refunded |
| **Giving up a seat** | Full refund up to a day before the event, with a reason the host reads |
| **Online** | Hosted at [seatlock.site](https://seatlock.site), on preprod |

An unlisted event is hidden from the app's list, not secret: everything on
Cardano can be read by anyone.

## How it compares

| | SeatLock | Luma | Eventbrite | Kickback (Ethereum) |
|---|---|---|---|---|
| Deposit that returns when you come | Yes | – | – | Yes |
| Deposit refunded by contract if cancelled | Yes | – | – | Yes |
| Public events | Yes | Yes | Yes | – |
| Events reached only by link | Yes | Yes | Yes | – |
| Scan tickets at the door | Yes | – | Yes | – |
| Approve each guest | **Next** | Yes | – | – |
| Waitlist | **Next** | Yes | – | – |

From each service's public help pages and posts, read in December 2026. A dash
means those pages did not say, not that the service cannot do it.

What we took from them:

- **Luma and Eventbrite**: a choice of who can find an event, and a preview
  before publishing.
- **Kickback**: reminders matter as much as the deposit, and organizers need a
  way to settle disputes about who came.

## Next

The [pitch](pitch.pdf) explains the order and why. Small pieces, which need no
change to the contracts:

1. **Reminders.** Email or messages before the event. Needs a small server, and
   guests' consent to hold their address.
2. **Organizer pages.** Past events and how many people came.
3. **Our own chain indexer**, so the app does not depend on one public API.

Larger pieces, which need new contracts and so a new deployment:

1. **Invite-only events.** The organizer approves each guest before they can
   reserve, with a waitlist when it is full.
2. **Independent judges** instead of one admin key, with a public process.
3. **Host bonds**, so that a host who fakes check-ins has something to lose.
4. **Large events.** Confirm in batches, to lift the 60-guest limit.
5. **Several kinds of ticket**, such as early bird or student.
6. **Deposits in a stablecoin**, which do not move with the price of ADA.
7. **Events with no deposit**: check-in and badges only, for hosts who want
   proof of attendance without asking guests to lock anything. Each seat
   holds at least 2 ADA today, because every output on Cardano must hold some.

Before mainnet: an independent audit of the contracts, and a first release of
the contracts-library they build on. The [known limitations](../spec/seatlock.md#known-limitations)
are listed in the specification.
