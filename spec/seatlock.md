# SeatLock protocol

## Overview

SeatLock holds event money in Cardano scripts and releases it based on proven
attendance. Every registration becomes a **seat**: a UTxO at the vault script
holding the attendee's deposit (and, for paid events, the ticket price). A seat
can end in exactly one of three ways:

1. **Claimed** at the door: the deposit (or badge reserve) goes back to the
   attendee, with a badge NFT for their first seat at the event; the ticket
   price moves to revenue.
2. **Swept** after the claim deadline: the seat is forfeited (no-show).
3. **Refunded** because the event was cancelled: the full amount goes back to
   the attendee.

For paid events, revenue is **settled** after the event: the platform fee goes
to the fee address and the rest is locked in the contracts-library **linear
vesting** contract with the organizer (or a club multisig) as beneficiary.

The contracts-library **Settings** instance acts as an emergency pause. While
`pause_protocol` is `True`, no sweep or settlement can happen, so no money
reaches the organizer or the platform from the vault. Claims and refunds are
never paused: a paused claim could run past the claim deadline and cost an
attendee who showed up their deposit.

## Actors

| Actor | Role |
|---|---|
| Organizer | Creates the event, cancels it, sweeps no-shows, settles revenue. Holds the organizer key. |
| Attendee | Locks a seat; receives deposit and badge on claim, or a full refund on cancellation. |
| Door scanner | One or more devices holding the scanner key. Sign check-in approvals off-chain, and decide which approvals include a badge. Cannot move funds. |
| Beneficiary | Receives the vested payout (organizer or a multisig). Fixed when the event is created. |
| Platform | Receives fees at the fee address fixed when the scripts are compiled. |
| Admin | Owns the Settings instance used as the emergency pause. |

## Assets

- **Event NFT**: one token under the one-shot `event_nft` policy. It
  authenticates the event record. Its policy id is the **event id**, and its
  asset name is always `event`. It stays
  at the `event` script forever.
- **Badge**: proof of attendance, minted under the `vault` script's own policy,
  so all events share one badge policy id. Asset name =
  `blake2b_256(event_id ++ attendee key hash)` (32 bytes), which ties the badge to one
  event and one attendee. An attendee has a badge if they hold **at least one**
  of this token; a larger quantity means nothing more.
- **Seat value**: lovelace at the vault, `deposit + ticket_price` (free events
  have `ticket_price = 0`).

## Validators

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../brand/images/architecture-dark.png">
  <img src="../brand/images/architecture-light.png" alt="The event_nft policy creates each event record, held by the event script. The vault reads the event record and the contracts-library Settings pause. It sends deposits, refunds and badges to attendees, forfeited deposits to the organizer, fees to the platform, and event revenue to contracts-library linear vesting." width="100%">
</picture>

Scripts are compiled in this order, each one using only hashes that are already
known:

1. `event`: no parameters.
2. `event_nft`: takes the `event` script hash and a seed, so each event has its
   own policy.
3. `vault`: takes the fee address, the Settings NFT and the linear vesting
   script hash.

The badge policy and the vault are **one script** with a spending and a minting
handler, because each must recognize the other: as separate scripts, each would
need the other's hash as a parameter. The vault reads the badge policy id from
its own script address.

### `event_nft` (minting policy, one-shot)

Parameters: `event_script: ScriptHash`, `seed: OutputReference`.

- Mint: `seed` is spent, exactly +1 token is minted, and it is sent to the
  `event_script` address with a well-formed `EventDatum` whose status is
  `Active`.
- Burn: never allowed.

### `event` (spending validator)

Datum:

```
EventDatum {
  seed: OutputReference,           -- the output spent to create the event
  name: ByteArray,                 -- shown to attendees, UTF-8
  organizer: VerificationKeyHash,
  beneficiary: Credential,         -- key or script that receives the vested payout
  scanner_key: ByteArray,          -- 32-byte ed25519 public key
  deposit: Int,                    -- lovelace returned on claim (free) or badge reserve (paid)
  ticket_price: Int,               -- 0 for free events
  event_start: POSIXTime,          -- check-in opens and cancelling closes
  event_end: POSIXTime,
  claim_deadline: POSIXTime,       -- check-in closes
  forfeit_fee_bps: Int,            -- 1000 = 10% of forfeited deposits (free events)
  revenue_fee_bps: Int,            -- 200 = 2% of settled revenue (paid events)
  settle_delay: Int,               -- ms from event_end until revenue can be settled (24 hours by default)
  vesting_duration: Int,           -- ms over which the payout vests (7 days by default)
  status: Active | Cancelled,
}
```

An `EventDatum` is **well-formed** if:

- `name` is 1 to 64 bytes
- `organizer` and `beneficiary` hashes are 28 bytes, and `scanner_key` is 32
  bytes
- `deposit` is at least 2 ADA
- `ticket_price` is 0 or at least 2 ADA
- `event_start < event_end` and `event_start < claim_deadline`
- `forfeit_fee_bps` and `revenue_fee_bps` are from 0 to 10000
- `settle_delay` is not negative and `vesting_duration` is positive

`event_nft` checks this when the event is created, that the record's `seed` is
its own `seed` parameter, and that the record's output
holds only ADA and the Event NFT, with no reference script.

Redeemers:

| Redeemer | Must hold |
|---|---|
| `UpdateScanner { key }` | Signed by `organizer`; status `Active`; output keeps the NFT and the datum with only `scanner_key` changed, to a 32-byte key. |
| `Cancel` | Signed by `organizer`; validity range ends before `event_start`; output keeps the NFT with `status = Cancelled`; nothing else changes. |

Cancelling is possible only before `event_start` and check-in only after it, so
no seat can be claimed from an event that is later cancelled.

In both cases the output is at the same `event` script address, keeps at least
the input's lovelace and has no reference script. `Cancelled` can never go back to `Active`.

An event record is never closed. Claims, sweeps, refunds and settlements all
read it, so removing it would lock every remaining seat and all unsettled
revenue forever. The vault cannot check that none remain, because a validator
sees only the UTxOs in its own transaction. The cost is that the record's
minimum ADA stays locked.

### `vault` (spending validator and badge policy)

Parameters: `fee_address: Address`, `settings_policy: PolicyId`,
`settings_token_name: AssetName`, `vesting_script: ScriptHash`.

#### Spending

"Not paused" means the Settings UTxO is a reference input and its
`pause_protocol` is `False`.

Every action reads the event record as a **reference input** and checks that it
carries the Event NFT of `seat.event_id`.

Datum, one type with two constructors:

```
VaultDatum {
  SeatDatum { event_id: PolicyId, attendee: Address }
  RevenueDatum { event_id: PolicyId, seat: OutputReference }  -- the seat it came from
}
```

`Claim`, `Sweep` and `Refund` spend only a `SeatDatum`; `Settle` spends only a
`RevenueDatum`.

`attendee` is the full address, including its stake part. Payouts must match it
exactly: otherwise whoever submits the transaction could attach their own stake
key, and many wallets would not show the attendee the money. Only an attendee
with a payment key, not a script, can check in.

A seat is **well-formed** if it holds exactly `deposit + ticket_price` lovelace,
no other assets and no reference script. The datum does not record an amount, so nothing can
disagree with what is locked. A malformed seat is not a valid registration: it
can only be refunded, and the app must not count it.

An output is **tagged** when its inline datum identifies the seat being spent:
`own_out_ref` itself, or a `RevenueDatum` with that seat's `event_id` and
`seat = own_out_ref`. An output that would carry 0 lovelace is not required.

A `RevenueDatum` output must be at the vault address with no stake part, and
hold only ADA and no reference script, so nobody can make it costly to settle.

Redeemers:

| Redeemer | Must hold |
|---|---|
| `Claim { signature, mint_badge }` | Seat well-formed; event `Active`; validity range starts at or after `event_start` and ends at or before `claim_deadline`; `signature` is a valid ed25519 signature by `scanner_key` over this seat's [approval message](#approval-message); a tagged output to `attendee` carries at least `deposit` lovelace; if `ticket_price > 0`, a tagged `RevenueDatum` output at the vault carries at least `ticket_price`. If `mint_badge` is `True`, the only token minted or burned under the vault's policy is +1 of this seat's badge, and the attendee output carries it; if `False`, none is. Never paused. |
| `Sweep` | Seat well-formed; signed by `organizer`; event `Active`; not paused; validity range starts after `claim_deadline`. Free event: a tagged output to `fee_address` carries at least `deposit × forfeit_fee_bps / 10000`, and a tagged output to the organizer carries the rest. Paid event: a tagged `RevenueDatum` output at the vault carries the whole seat. |
| `Refund` | Event `Cancelled`, or the seat is malformed. Unless the attendee signed, a tagged output to `attendee` carries at least everything the seat holds, so anyone else who submits pays the transaction fee. Never paused. |
| `Settle` | Signed by `organizer`; not paused; validity range starts at or after `event_end + settle_delay`; every vault input is a `RevenueDatum` of the same event, and `total` is the lovelace they hold; sends `total × revenue_fee_bps / 10000` to `fee_address`; locks the rest at the `vesting_script` address with datum `{ beneficiary: event.beneficiary, locker: organizer, vesting: [(ada, total − fee)], start_time, end_time: start_time + vesting_duration, recovery_time: end_time + 30 days }`, where `start_time` is the start of the validity range. |

#### Approval message

The scanner signs exactly these 91 bytes, joined in this order:

| Field | Bytes |
|---|---|
| `event_id` | 28 |
| `attendee` payment key hash | 28 |
| Seat's transaction id | 32 |
| Seat's output index, big-endian | 2 |
| `mint_badge`: `01` for `True`, `00` for `False` | 1 |

On-chain and off-chain tests must both accept this example, and reject it with
`mint_badge = False`:

```
event_id      aa repeated 28 times
attendee key  bb repeated 28 times
transaction   cc repeated 32 times
output index  259 (0103)
mint_badge    True (01)
private seed  01 repeated 32 times
scanner_key   8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c
signature     e21cc6d16255a5629c34895cc8de0dd5dc69fd7bf7f62437449f73c0b0eb28b2
              706de2041dbcfbd142e278c0ae0ff5dc295878d99d6313e88cfc8aebc7adc600
```

#### Minting (badge policy)

- Mint: exactly +1 of one token and nothing else under this policy, in a
  transaction that spends a UTxO at this script's own address with
  `Claim { mint_badge: True }`. The spending handler checks the asset name and
  who receives it.
- Burn: allowed when nothing is minted (the holder can always destroy their own
  badge).

#### Several seats, one attendee

An attendee may hold several seats at one event, for example for guests. The
scanner approves the first with `mint_badge = True` and the others with
`mint_badge = False`, so every seat that checks in gets its deposit back but
only the first gets a badge. Scanner devices for one event share a check-in
list to do this.

The chain cannot check this itself without a registry UTxO that every claim
spends, which would make check-ins queue at the door. Relying on the scanner
adds no new trust, because it already decides who attended. It does sign the
choice, so an attendee cannot change it.

## Transactions

| Transaction | Inputs | Outputs | Mint |
|---|---|---|---|
| Create event | seed UTxO | event script: Event NFT + `EventDatum` | +1 Event NFT |
| Register | attendee wallet | vault: exactly `deposit + ticket_price` + `SeatDatum` | |
| Claim | seat (`Claim`); ref: event | attendee: deposit + badge (if approved); vault revenue (paid) | +1 badge (if approved) |
| Sweep | seats (`Sweep`); ref: event, Settings | fee address + organizer (free) or revenue (paid) | |
| Cancel | event (`Cancel`) | event script: NFT + `Cancelled` datum | |
| Refund | seats (`Refund`); ref: event | attendee: everything the seat holds | |
| Settle | revenue UTxOs (`Settle`); ref: event, Settings | fee address; vesting lock | |
| Claim payout | vesting UTxO (contracts-library) | beneficiary | |

## Invariants

1. A seat's value leaves the vault only through Claim, Sweep, Refund or Settle.
2. Every output a Claim, Sweep or Refund requires is tagged with the spent
   seat's output reference, and a Settle spends nothing else from the vault, so
   one output can never satisfy two obligations (double satisfaction).
3. Every badge comes from a claim the event's scanner key approved with a badge,
   and goes to that seat's attendee. One badge per attendee per event is the
   scanner's job, not an on-chain guarantee.
4. After cancellation, every seat is refundable for everything it holds; no
   badge can be minted and nothing can be swept. No seat can have been claimed
   before the cancellation.
5. No action requires a platform fee above the rates written in the event
   record.
6. The scanner key can approve check-ins but cannot move funds.
7. Time is read only from the transaction validity range.
8. An event record is never destroyed, so a seat can always be resolved against
   it.
9. The pause never blocks money or badges going to an attendee.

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
of the transaction that made the event's current UTxO, under label `73285625`
("SEATLOCK" on a phone's keypad). The organizer signs that transaction, so
nobody else can change it. No validator reads it.

```
{ <event id, in hex>: {
    description, host, place, link,
    city, country: [String],                   -- each in pieces of 64 bytes or less
    online: 1,                                 -- held online
    at: [Int, Int],                            -- latitude and longitude, times 100000
    area: 1,                                   -- `at` is only the neighborhood
    cover: Int,                                -- picks the cover's color
    capacity: Int,                             -- seats the app offers
    unlisted: 1                                -- left out of the app's public list
} }
```

All fields are optional. To change them, the organizer sends `UpdateScanner`
with the key the event already has. Every transaction that updates an event
must repeat its details, or they are lost.

- `unlisted` hides an event from the app's list only. Like everything on the
  chain, the event and its seats stay public.
- `capacity` is checked by the app only. Someone using other software, or two
  people registering at the same moment, can go past it.
- The chain keeps every version for good, so a place can never be taken back.
  The app warns about private addresses.
- `host` proves nothing about who runs the event.

## Known limitations (v1)

- Nothing proves that an event took place. An organizer who never runs it and
  does not cancel receives the deposits, and any ticket money, after the
  deadline. An honest one whose event falls through after `event_start` cannot
  cancel either. Planned: an organizer bond and a
  minimum-attendance rule.
- Registration is not validated on-chain (Cardano does not run a script when
  funds are locked); malformed seats can only be refunded to their owner.
- A seat whose datum is unreadable, or names an event that does not exist,
  cannot be recovered. The app must build the seat datum.
- A pause does not stop claims, so it cannot contain a bug in the claim path.
- A scanner key holder can approve people who did not attend, or approve more
  than one badge for an attendee.
- The organizer chooses `settle_delay` and `vesting_duration`, so they can make
  both very short. The app must show them to attendees before registration.
- A small fee can be below the minimum ADA an output must hold. The organizer
  covers the difference.
- Capacity limits are enforced off-chain.
