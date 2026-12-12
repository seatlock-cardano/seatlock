# SeatLock protocol

## Overview

SeatLock holds event money in Cardano scripts and releases it based on proven
attendance. Every registration becomes a **seat**: a UTxO at the vault script
holding the attendee's deposit (free events) or ticket price (paid events), and
the attendee's key joins the event's guest list. One wallet, one seat.

**No proof, no money.** The organizer receives nothing until the event is
**confirmed**. It confirms itself when, 24 hours after check-in closes, at
least 60% of the registered guests hold their attendance badge and no guest
has reported a problem. Otherwise the admin decides within 7 days. (These two
periods are fixed per deployment, see [Periods](#periods).) An event
that is cancelled, rejected or never confirmed in time refunds everyone.

A seat can end in exactly one of three ways:

1. **Claimed** at the door: the deposit goes back to the attendee with a badge
   NFT, which proves they came; the ticket price moves to revenue.
2. **Swept** once the event is confirmed: the seat is forfeited (no-show).
3. **Refunded** because the event was cancelled or never confirmed, or because
   the guest gave up their seat at least 24 hours before the event: the full
   amount goes back to the attendee.

For paid events, revenue is **settled** once the event is confirmed: the
platform fee goes to the fee address and the rest is locked in the
contracts-library **linear vesting** contract with the organizer (or a club
multisig) as beneficiary. Revenue of an event that is not confirmed goes back
to the attendees who paid it.

The contracts-library **Settings** instance acts as an emergency pause. While
`pause_protocol` is `True`, no sweep or settlement can happen, so no money
reaches the organizer or the platform from the vault. Claims and refunds are
never paused: a paused claim could run past the claim deadline and cost an
attendee who showed up their deposit.

## Actors

| Actor | Role |
|---|---|
| Organizer | Creates the event, cancels it until it is confirmed, sweeps no-shows, settles revenue. Holds the organizer key. |
| Attendee | Registers (one seat per wallet); receives deposit and badge on claim, or a full refund if the event is not confirmed; can report a problem. |
| Door scanner | One or more devices holding the scanner key. Sign check-in approvals off-chain, for one ticket or as a door code that changes every 15 seconds. Cannot move funds. |
| Anyone | Can confirm an event that meets the rules, and refund seats that are owed back. |
| Beneficiary | Receives the vested payout (organizer or a multisig). Fixed when the event is created. |
| Platform | Receives fees at the fee address fixed when the scripts are compiled. |
| Admin | Owns the Settings instance used as the emergency pause, and decides events that cannot confirm themselves: confirm, or cancel so that everyone is refunded. Cannot move funds. Its key hash is the Settings instance's `authKeyHash`. |

## Assets

- **Event NFT**: one token under the one-shot `event_nft` policy. It
  authenticates the event record. Its policy id is the **event id**, and its
  asset name is always `event`. It stays
  at the `event` script forever.
- **Info NFT**: one token named `info` under the same policy. It marks the
  event's **details UTxO**, which only the organizer can move: the event's
  details are metadata of the transaction that made it. Guests change the
  record when they register or report, so the details cannot live there.
- **Badge**: proof of attendance, minted under the `vault` script's own policy,
  so all events share one badge policy id. Asset name =
  `blake2b_256(event_id ++ attendee key hash)` (32 bytes), which ties the badge to one
  event and one attendee. An attendee has a badge if they hold **at least one**
  of this token; a larger quantity means nothing more.
- **Seat value**: lovelace at the vault, `deposit + ticket_price`. Free events
  have `ticket_price = 0`; paid events have `deposit = 0`.

## Validators

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../brand/images/architecture-dark.png">
  <img src="../brand/images/architecture-light.png" alt="The event_nft policy creates each event record, held by the event script. The vault reads the event record and the contracts-library Settings pause. It sends deposits, refunds and badges to attendees, forfeited deposits to the organizer, fees to the platform, and event revenue to contracts-library linear vesting." width="100%">
</picture>

Scripts are compiled in this order, each one using only hashes that are already
known:

1. `vault`: takes the fee address, the Settings NFT, the linear vesting
   script hash and the periods.
2. `event`: takes the `vault` script hash (which is also the badge policy),
   the admin's key hash and the periods.
3. `event_nft`: takes the `event` script hash and a seed, so each event has its
   own policy.

The badge policy and the vault are **one script** with a spending and a minting
handler, because each must recognize the other: as separate scripts, each would
need the other's hash as a parameter. The vault reads the badge policy id from
its own script address.

### Periods

```
Periods {
  review: Int,     -- ms after claim_deadline during which guests can report
  decision: Int,   -- ms after that during which the event can be confirmed
}
```

Both `vault` and `event` take the same `Periods`, so every event of one
deployment follows the same timeline. Public networks use 24 hours and 7 days
(`event_record.public_periods`). A local devnet deploys shorter ones (60 s and
120 s from the CLI, 20 s and 30 s in the integration test), so the whole
timeline can be exercised in minutes. The deployment file records the periods
it was compiled with; off-chain code must use the same ones, or its addresses
will not match.

### `event_nft` (minting policy, one-shot)

Parameters: `event_script: ScriptHash`, `seed: OutputReference`.

- Mint: `seed` is spent; exactly +1 `event` and +1 `info` are minted. The
  `event` token goes to the `event_script` address with a well-formed
  `EventDatum`, and the `info` token to the same address with the datum
  `InfoDatum { organizer }`, the record's organizer. Each of these outputs
  holds only ADA and its token, with no reference script.
- Burn: never allowed.

### `event` (spending validator)

Parameters: `vault: ScriptHash`, `admin: VerificationKeyHash`, `periods: Periods`.

Datum:

```
EventDatum {
  seed: OutputReference,           -- the output spent to create the event
  name: ByteArray,                 -- shown to attendees, UTF-8
  organizer: VerificationKeyHash,
  beneficiary: Credential,         -- key or script that receives the vested payout
  scanner_key: ByteArray,          -- 32-byte ed25519 public key
  deposit: Int,                    -- lovelace returned on claim; 0 for paid events
  ticket_price: Int,               -- 0 for free events; a no-show loses it
  event_start: POSIXTime,          -- check-in opens
  event_end: POSIXTime,
  claim_deadline: POSIXTime,       -- check-in closes
  forfeit_fee_bps: Int,            -- 1000 = 10% of forfeited deposits (free events)
  revenue_fee_bps: Int,            -- 200 = 2% of settled revenue (paid events)
  settle_delay: Int,               -- ms from event_end until revenue can be settled (24 hours by default)
  vesting_duration: Int,           -- ms over which the payout vests (7 days by default)
  capacity: Int,                   -- the most guests who can register, 1 to 60
  guests: List<VerificationKeyHash>,   -- every registered guest, newest first
  reports: List<VerificationKeyHash>,  -- guests who reported a problem, newest first
  status: Active | Cancelled | Confirmed,
}
```

The timeline, from the record:

```
unregister_end = event_start - 24 hours              -- guests can give up their seat before then
review_end     = claim_deadline + periods.review     -- guests can report until then (24 hours)
decision_end   = review_end + periods.decision       -- the event must be confirmed by then (7 days)
```

The 24-hour notice is a constant, not a period: it is the same on every
network, and a devnet tests it with events more than a day away.

An `EventDatum` is **well-formed** if:

- `name` is 1 to 64 bytes
- `organizer` and `beneficiary` hashes are 28 bytes, and `scanner_key` is 32
  bytes
- free event (`ticket_price = 0`): `deposit` is at least 2 ADA; paid event:
  `deposit = 0` and `ticket_price` is at least 2 ADA
- `event_start < event_end` and `event_start < claim_deadline`
- `forfeit_fee_bps` and `revenue_fee_bps` are from 0 to 10000
- `settle_delay` is not negative and `vesting_duration` is positive
- `capacity` is from 1 to 60
- `guests` and `reports` are empty, and `status` is `Active`

`event_nft` checks this when the event is created, and that the record's
`seed` is its own `seed` parameter.

The `event` script also holds the details UTxO, with datum
`InfoDatum { organizer: VerificationKeyHash }`. It can be spent only with
`UpdateDetails`, signed by that organizer, with an output back at the same
address that keeps its value and datum and has no reference script.

Redeemers:

| Redeemer | Must hold |
|---|---|
| `UpdateScanner { key }` | Signed by `organizer`; `scanner_key` changes, to a 32-byte key. |
| `Cancel` | Signed by `organizer`; `status` becomes `Cancelled`. Possible at any time until the event is confirmed. |
| `Register { guest }` | Signed by `guest`; validity range ends before `claim_deadline`; `guest` is not in `guests`, and `guests` is shorter than `capacity`; an output at the vault (any stake part) holds exactly `deposit + ticket_price` lovelace, no reference script and an inline `SeatDatum` for this event whose `attendee` has payment key `guest`; `guest` is added to the front of `guests`. |
| `Report { guest }` | Signed by `guest`; `guest` is in `guests` and not in `reports`; validity range ends at or before `review_end`; `guest` is added to the front of `reports`. |
| `Confirm` | Anyone; `reports` is empty; validity range starts after `review_end` and ends at or before `decision_end`; the reference inputs hold the badges of at least 60% of `guests` (see [Attendance](#attendance)); `status` becomes `Confirmed`. |
| `UpdateDetails` | Never, on the record: only on the details UTxO. |
| `Unregister { guest }` | Signed by `guest`; `guest` is in `guests`; validity range ends before `unregister_end`; `guest` is removed from `guests`, and from `reports` if there. The guest's seat is then malformed (its attendee is not a guest), so anyone can refund it in full: see the vault's `Refund`. |
| `Decide { approve }` | Signed by the admin. `approve = True`: validity range as for `Confirm`, and `status` becomes `Confirmed`. `approve = False`: at any time, `status` becomes `Cancelled`. |

Every redeemer requires `status = Active` and an output at the same `event`
script address, with at least the input's value, no reference script, and the
datum with only the change described. Neither `Cancelled` nor `Confirmed` can
change again.

#### Attendance

A guest attended if a reference input holds a positive quantity of the badge
named `blake2b_256(event_id ++ guest)` under the vault's policy. Each guest
counts once, however many badges are shown. The event confirms itself if
`attended × 10000 ≥ length(guests) × 6000`. An event without guests can
confirm itself; there is nothing to pay out.

Only a check-in can mint a badge, and only for a registered guest, so the
count can be inflated only by the scanner key's holder together with wallets
on the guest list: see [Known limitations](#known-limitations).

Capacity is capped at 60 so that confirming fits in one transaction: with 60
guests and 36 badges, the check uses about 6.2 million of the 14 million memory
units a transaction may use.

An event record is never closed. Claims, sweeps, refunds and settlements all
read it, so removing it would lock every remaining seat and all unsettled
revenue forever. The vault cannot check that none remain, because a validator
sees only the UTxOs in its own transaction. The cost is that the record's
minimum ADA stays locked.

### `vault` (spending validator and badge policy)

Parameters: `fee_address: Address`, `settings_policy: PolicyId`,
`settings_token_name: AssetName`, `vesting_script: ScriptHash`,
`periods: Periods`.

#### Spending

"Not paused" means the Settings UTxO is a reference input and its
`pause_protocol` is `False`.

Every action reads the event record as a **reference input** and checks that it
carries the Event NFT of `seat.event_id`.

Datum, one type with two constructors:

```
VaultDatum {
  SeatDatum { event_id: PolicyId, attendee: Address }
  RevenueDatum { event_id: PolicyId, seat: OutputReference, attendee: Address }
}
```

`seat` is the seat the revenue came from, and `attendee` that seat's attendee.
`Claim` and `Sweep` spend only a `SeatDatum`; `Settle` spends only a
`RevenueDatum`; `Refund` spends either.

`attendee` is the full address, including its stake part. Payouts must match it
exactly: otherwise whoever submits the transaction could attach their own stake
key, and many wallets would not show the attendee the money. Only an attendee
with a payment key, not a script, can check in.

A seat is **well-formed** if it holds exactly `deposit + ticket_price` lovelace,
no other assets and no reference script, and its attendee's payment key is in
the event's `guests`. The datum does not record an amount, so nothing can
disagree with what is locked. A malformed seat is not a valid registration: it
can only be refunded, and the app must not count it.

An event's money is **refundable** if its status is `Cancelled`, or it is
still `Active` and the validity range starts after `decision_end`.

An output is **tagged** when its inline datum identifies the seat being spent:
`own_out_ref` itself, or a `RevenueDatum` with that seat's `event_id` and
`seat = own_out_ref`. An output that would carry 0 lovelace is not required.

A `RevenueDatum` output must be at the vault address with no stake part, and
hold only ADA and no reference script, so nobody can make it costly to settle.

Redeemers:

| Redeemer | Must hold |
|---|---|
| `Claim { approval }` | Seat well-formed; event `Active`; validity range starts at or after `event_start` and ends at or before `claim_deadline`; signed by the attendee's payment key; `approval` is valid (below); the only token minted or burned under the vault's policy is +1 of this attendee's badge; a tagged output to `attendee` carries at least `deposit` lovelace and the badge; if `ticket_price > 0`, a tagged `RevenueDatum` output at the vault carries at least `ticket_price`. Never paused. |
| `Sweep` | Seat well-formed; signed by `organizer`; event `Confirmed`; not paused; validity range starts after `claim_deadline`. Free event: a tagged output to `fee_address` carries at least `deposit × forfeit_fee_bps / 10000`, and a tagged output to the organizer carries the rest. Paid event: a tagged `RevenueDatum` output at the vault carries the whole seat. |
| `Refund` (seat) | The seat is malformed, or the event's money is refundable. Unless the attendee signed, a tagged output to `attendee` carries at least everything the seat holds, so anyone else who submits pays the transaction fee. Never paused. |
| `Refund` (revenue) | The event's money is refundable. The same output rule, to the revenue's `attendee`. Never paused. |
| `Settle` | Event `Confirmed`; signed by `organizer`; not paused; validity range starts at or after `event_end + settle_delay`; every vault input is a `RevenueDatum` of the same event, and `total` is the lovelace they hold; sends `total × revenue_fee_bps / 10000` to `fee_address`; locks the rest at the `vesting_script` address with datum `{ beneficiary: event.beneficiary, locker: organizer, vesting: [(ada, total − fee)], start_time, end_time: start_time + vesting_duration, recovery_time: end_time + 30 days }`, where `start_time` is the start of the validity range. |

An approval is one of:

```
Approval {
  ForSeat { signature }        -- the door scanned this guest's ticket
  AtDoor { time, signature }   -- the guest scanned the code the door showed at `time`
}
```

- `ForSeat`: `signature` is a valid ed25519 signature by `scanner_key` over
  this seat's [approval message](#approval-message).
- `AtDoor`: `signature` is a valid ed25519 signature by `scanner_key` over the
  [door message](#door-message) for `time`, and the validity range starts at or
  after `time` and ends at or before `time + 2 minutes`.

The attendee's signature is what makes a door code safe to show on a screen:
only a registered guest's own wallet can use it, once per seat.

#### Approval message

The scanner signs exactly these 91 bytes, joined in this order:

| Field | Bytes |
|---|---|
| `event_id` | 28 |
| `attendee` payment key hash | 28 |
| Seat's transaction id | 32 |
| Seat's output index, big-endian | 2 |
| `01` (in v1 a badge flag; every check-in now mints a badge) | 1 |

On-chain and off-chain tests must both accept this example, and reject the
signature of the same message ending in `00`:

```
event_id      aa repeated 28 times
attendee key  bb repeated 28 times
transaction   cc repeated 32 times
output index  259 (0103)
last byte     01
private seed  01 repeated 32 times
scanner_key   8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c
signature     e21cc6d16255a5629c34895cc8de0dd5dc69fd7bf7f62437449f73c0b0eb28b2
              706de2041dbcfbd142e278c0ae0ff5dc295878d99d6313e88cfc8aebc7adc600
```

#### Door message

A door screen signs exactly these 40 bytes, joined in this order, and shows a
new code every 15 seconds:

| Field | Bytes |
|---|---|
| `event_id` | 28 |
| `"door"` in ASCII (`646f6f72`) | 4 |
| `time`, POSIX milliseconds, big-endian | 8 |

Example: event id `aa` repeated 28 times, `time` 1060000, private seed `01`
repeated 32 times:

```
message    aaaa…aa 646f6f72 0000000000102ca0
signature  346faf2f550c5df3747dbb92df42492eab28b1fb130e7733068456ec1bbed868
           f4d3e9c7c2e2769dad5d59ed60f4c4e05842b9a52afa980806305928513beb09
```

A code stays valid on chain for 2 minutes, though the screen changes every 15
seconds: Cardano makes a block about every 20 seconds, and the guest needs
time to sign.

The screen dates each code 30 seconds in the past. A transaction's validity
range can only start at a slot that a node already considers reached, and a
guest's phone or the node may run a little behind the screen's clock: a code
dated "now" could be refused as coming from the future. So a code is usable
for about 90 seconds after it appears.

#### Minting (badge policy)

- Mint: exactly +1 of one token and nothing else under this policy, in a
  transaction that spends a UTxO at this script's own address with `Claim`.
  The spending handler checks the asset name and who receives it.
- Burn: allowed when nothing is minted (the holder can always destroy their own
  badge, though an event that is not yet confirmed then counts them as absent).

Check-ins never touch the event record, so they do not queue at the door. The
guest list is written at registration, which does: two people registering at
the same moment means one of them sends again.

## Transactions

| Transaction | Inputs | Outputs | Mint |
|---|---|---|---|
| Create event | seed UTxO | event script: Event NFT + `EventDatum`; Info NFT + `InfoDatum`; details as metadata | +1 Event NFT, +1 Info NFT |
| Update details | details UTxO (`UpdateDetails`) | event script: Info NFT + `InfoDatum`; details as metadata | |
| Register | event (`Register`), attendee wallet | event script: record with the guest added; vault: exactly `deposit + ticket_price` + `SeatDatum` | |
| Claim | seat (`Claim`); ref: event | attendee: deposit + badge; vault revenue (paid) | +1 badge |
| Report | event (`Report`) | event script: record with the report added | |
| Unregister | event (`Unregister`) | event script: record without the guest; the reason as metadata | |
| Confirm | event (`Confirm`); ref: badges | event script: `Confirmed` record | |
| Decide | event (`Decide`) | event script: `Confirmed` or `Cancelled` record | |
| Sweep | seats (`Sweep`); ref: event, Settings | fee address + organizer (free) or revenue (paid) | |
| Cancel | event (`Cancel`) | event script: NFT + `Cancelled` datum | |
| Refund | seats or revenue (`Refund`); ref: event | attendee: everything the UTxO holds | |
| Settle | revenue UTxOs (`Settle`); ref: event, Settings | fee address; vesting lock | |
| Claim payout | vesting UTxO (contracts-library) | beneficiary | |

## Invariants

1. A seat's value leaves the vault only through Claim, Sweep, Refund or Settle.
2. Every output a Claim, Sweep or Refund requires is tagged with the spent
   seat's output reference, and a Settle spends nothing else from the vault, so
   one output can never satisfy two obligations (double satisfaction).
3. Every badge comes from a check-in the event's scanner key approved and the
   attendee signed, for a registered guest, and goes to that seat's attendee.
4. No money reaches the organizer or the platform from an event that is not
   `Confirmed`. Once an event is `Cancelled`, or is still `Active` after
   `decision_end`, every seat and every revenue UTxO is refundable for
   everything it holds, and nothing can be swept or settled.
5. An event confirms itself only after the review period, without reports,
   and with at least 60% of its guests' badges. Only the admin can confirm one
   otherwise, and only before `decision_end`. The admin cannot move funds.
6. Each payment key is on an event's guest list at most once.
7. No action requires a platform fee above the rates written in the event
   record.
8. The scanner key can approve check-ins but cannot move funds.
9. Time is read only from the transaction validity range.
10. An event record is never destroyed, so a seat can always be resolved
    against it.
11. The pause never blocks money or badges going to an attendee.

## What the app must check

The validators cannot check these, so anything that registers attendees must:

- **The event is genuine.** The vault recognizes an event only by its NFT's
  policy id, and anyone can make a token under a policy of their own, then change
  the "event" as they please. In a genuine event, the hash of `event_nft` with
  the record's `seed` is the event id.
- **The seat is well-formed.** Do not count one that is not.
- **The name is only a label.** Two events can have the same name, and nothing
  proves who runs one.

## Event details

What an organizer tells people about an event, beyond its record, is metadata
of the transaction that made the event's current **details UTxO** (the one
holding the Info NFT), under label `73285625` ("SEATLOCK" on a phone's keypad).
Only the organizer can make that transaction, so nobody else can change the
details. No validator reads them.

```
{ <event id, in hex>: {
    description, host, place, link,
    city, country: [String],                   -- each in pieces of 64 bytes or less
    online: 1,                                 -- held online
    at: [Int, Int],                            -- latitude and longitude, times 100000
    area: 1,                                   -- `at` is only the neighborhood
    cover: Int,                                -- picks the cover's color
    capacity: Int,                             -- seats the app offers
    image: [String],                           -- picture link, in pieces of 64 bytes or less
    badge_image: 1,                            -- badges show the picture
    unlisted: 1                                -- left out of the app's public list
} }
```

All fields are optional. To change them, the organizer spends the details UTxO
with `UpdateDetails`, in a transaction carrying the new details. It does not
touch the record, so it never collides with a registration.

- `unlisted` hides an event from the app's list only. Like everything on the
  chain, the event and its seats stay public.
- `capacity` in the details is only what the app offers. The record's
  `capacity` is the limit the chain enforces.
- `image`: a link to the event's picture (in pieces of 64 bytes or less), and
  `badge_image: 1` to use it on the attendance badges instead of SeatLock's.
- The chain keeps every version for good, so a place can never be taken back.
  The app warns about private addresses.
- `host` proves nothing about who runs the event.

## Known limitations

- **One wallet is not one person.** Anyone can make wallets for free. An
  organizer who registers wallets of their own and checks them in can reach
  60% for an event that never took place. What stops this today is the 24-hour
  review: one guest's report sends the event to the admin. Book events from
  people you trust.
- **The admin is one key**, held by the SeatLock team, for now. It can confirm
  an event the rules did not, or cancel one so that everyone is refunded, but
  it can never take money. Planned: independent judges and a public process.
- **A door code can be passed on.** A code stays valid on chain for 2 minutes,
  so a guest at the door could send it to a friend who is not there. Scanning
  each ticket at the door is the stricter way.
- **Guests must speak up within 24 hours** of check-in closing. After that, an
  event with enough badges confirms itself.
- **No-shows lose their deposit or ticket** once the event is confirmed, as
  before.
- A seat whose datum is unreadable, or names an event that does not exist,
  cannot be recovered. The app must build the seat datum.
- A pause does not stop claims, so it cannot contain a bug in the claim path.
- The organizer chooses `settle_delay` and `vesting_duration`, so they can make
  both very short. The app must show them to attendees before registration.
- A small fee can be below the minimum ADA an output must hold. The organizer
  covers the difference.
- Each registration adds 28 bytes to the event record, so the record's minimum
  ADA grows; each guest adds that ADA when they register, and it stays locked
  with the record.
- Events are capped at 60 guests so that confirming fits in one transaction.
- **A reason for leaving is public for good.** It travels as metadata of the
  `Unregister` transaction (label 73285625, `{event_id: {leave: [text]}}`). No
  validator reads it; the app requires one, up to 200 bytes, and warns guests.
- Giving up a seat and refunding it are two transactions: the refund reads the
  record, which the first one changes. Between them, if the guest registered
  again, the old seat would count as theirs again. The app refuses to register
  a wallet that still has a seat at the event; the contract does not.
