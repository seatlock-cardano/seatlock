# Roadmap

What SeatLock does today, how it compares, and what we would build next. Nothing
under *Next* is promised: the order depends on funding and on what people ask
for.

## Today

| Area | What works |
|---|---|
| **Kinds of event** | Free with a deposit, or paid with a ticket price and a deposit |
| **Visibility** | Public (listed), or unlisted (by link only) |
| **Places** | In person with a map and directions, or online; search by city, country or distance, nearest first |
| **Event page** | Description, host, place, web page, cover color, calendar file, share link |
| **Guest limit** | Reservations stop in the app when it is reached, or when the event starts |
| **Door** | Camera scanner on any phone or laptop, several devices, replaceable door key |
| **Proof of attendance** | A badge NFT, made at check-in |
| **Money** | Deposit returned at check-in, full refund if cancelled, ticket money released over time |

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

Small pieces, which need no change to the contracts:

1. **Reminders.** Email or messages before the event. Needs a small server, and
   guests' consent to hold their address.
2. **A hosted app.** A public address, so phones can scan over HTTPS.
3. **Organizer pages.** Past events and how many people came.
4. **Cover pictures**, beside the cover colors.

Larger pieces, which need new contracts and so a new deployment:

1. **Invite-only events.** The organizer approves each guest before they can
   reserve, with a waitlist when it is full.
2. **Cancel a reservation.** All or part of the deposit back, up to a cut-off
   the organizer sets.
3. **Protection at paid events.** An organizer's bond and a minimum attendance,
   so that someone who never holds the event cannot keep the ticket money. This
   is the main [known limitation](../spec/seatlock.md#known-limitations-v1).
4. **Guest limits kept by the contract**, not only by the app.
5. **Several kinds of ticket**, such as early bird or student.
6. **Deposits in a stablecoin**, which do not move with the price of ADA.

Before mainnet: an independent audit of the contracts, and a first release of
the contracts-library they build on.
