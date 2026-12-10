# SeatLock protocol

## Overview

SeatLock holds event money in Cardano scripts and releases it based on proven
attendance. Every registration becomes a **seat**: a UTxO at the vault script
holding the attendee's deposit (and, for paid events, the ticket price). A seat
can end in exactly one of three ways:

1. **Claimed** at the door: the deposit (or badge reserve) goes back to the
   attendee together with one badge NFT; the ticket price moves to revenue.
2. **Swept** after the claim deadline: the seat is forfeited (no-show).
3. **Refunded** because the event was cancelled: the full amount goes back to
   the attendee.

For paid events, revenue is **settled** after the event: the platform fee goes
to the fee address and the rest is locked in the contracts-library **linear
vesting** contract with the organizer (or a club multisig) as beneficiary.

The contracts-library **Settings** instance acts as an emergency pause. While
`pause_protocol` is `True`, no new claim, sweep or settlement can happen.
Refunds are never paused, so attendees can always get their money back from a
cancelled event.

## Actors

| Actor | Role |
|---|---|
| Organizer | Creates the event, cancels it, sweeps no-shows, settles revenue. Holds the organizer key. |
| Attendee | Locks a seat; receives deposit and badge on claim, or a full refund on cancellation. |
| Door scanner | A device holding the scanner key. Signs check-in approvals off-chain. Cannot move funds. |
| Beneficiary | Receives the vested payout (organizer or a multisig). |
| Platform | Receives fees at the fee address fixed when the scripts are compiled. |
| Admin | Owns the Settings instance used as the emergency pause. |

## Assets

- **Event NFT**: one token under the one-shot `event_nft` policy. It
  authenticates the event record. Its policy id is the **event id**.
- **Badge**: one token per attendee per event under the `badge` policy,
  parameterized by the event id. Asset name = the attendee's payment key hash
  (28 bytes), so a wallet can hold at most one badge per event.
- **Seat value**: lovelace at the vault, `deposit + ticket_price` (free events
  have `ticket_price = 0`).

## Validators

### `event_nft` (minting policy, one-shot)

Parameters: `seed: OutputReference`.

- Mint: `seed` is spent, exactly +1 token is minted, and it is sent to the
  `event` script address with a well-formed `EventDatum`.
- Burn: exactly −1 (closing the event record).

### `event` (spending validator)

Datum:

```
EventDatum {
  organizer: VerificationKeyHash,
  scanner_key: ByteArray,          -- 32-byte ed25519 public key
  deposit: Int,                    -- lovelace returned on claim (free) or badge reserve (paid)
  ticket_price: Int,               -- 0 for free events
  event_start: POSIXTime,
  event_end: POSIXTime,
  claim_deadline: POSIXTime,       -- event_start <= claim_deadline
  forfeit_fee_bps: Int,            -- 1000 = 10% of forfeited deposits (free events)
  revenue_fee_bps: Int,            -- 200 = 2% of settled revenue (paid events)
  vesting_days: Int,               -- 7 in the examples
  status: Active | Cancelled,
}
```

Redeemers:

| Redeemer | Must hold |
|---|---|
| `UpdateScanner { key }` | Signed by `organizer`; status `Active`; output keeps the NFT and the datum with only `scanner_key` changed. |
| `Cancel` | Signed by `organizer`; validity range ends before `event_start`; output keeps the NFT with `status = Cancelled`; nothing else changes. |
| `Close` | Signed by `organizer`; after `claim_deadline` (or cancelled); the Event NFT is burned. |

`Cancelled` can never go back to `Active`.

### `vault` (spending validator)

Parameter: `fee_address: Address`, `settings_policy: PolicyId`.

Every action reads the event record as a **reference input** and checks that it
carries the Event NFT of `seat.event_id`.

Seat datum:

```
SeatDatum { event_id: PolicyId, attendee: VerificationKeyHash, amount: Int }
RevenueDatum { event_id: PolicyId }
```

Redeemers:

| Redeemer | Must hold |
|---|---|
| `Claim { signature }` | Event `Active`; not paused; validity range ends at or before `claim_deadline`; `signature` is a valid ed25519 signature by `scanner_key` over `serialise(event_id, attendee, own_out_ref)`; an output to `attendee` carries at least `deposit` lovelace plus exactly 1 badge and an inline datum equal to `own_out_ref`; if `ticket_price > 0`, a vault output with `RevenueDatum { event_id }` carries at least `ticket_price` and the same tag; exactly 1 badge is minted. |
| `Sweep` | Signed by `organizer`; event `Active`; not paused; validity range starts after `claim_deadline`. Free event: an output to `fee_address` carries at least `amount × forfeit_fee_bps / 10000`, the rest goes to the organizer. Paid event: the whole seat moves to a `RevenueDatum` output. Each output is tagged with `own_out_ref`. |
| `Refund` | Event `Cancelled`, or the seat's `amount` does not match the event rules (a malformed seat). An output to `attendee` carries at least `amount` (minus the fee allowance when the attendee pays) and is tagged with `own_out_ref`. Anyone can submit. Never paused. |
| `Settle` | Signed by `organizer`; not paused; validity range starts at least 24 hours after `event_end`; spends `RevenueDatum` UTxOs of one event; sends `total × revenue_fee_bps / 10000` to `fee_address`; locks the rest at the contracts-library linear vesting address with datum `{ beneficiary, locker: organizer, vesting: [(ada, total − fee)], start_time: now, end_time: now + vesting_days, recovery_time: end_time + 30 days }`. |

### `badge` (minting policy)

Parameter: `event_id: PolicyId`.

- Mint: exactly +1 token of this policy in the transaction; its asset name is
  the `attendee` of a seat of `event_id` spent with `Claim` in the same
  transaction.
- Burn: allowed (the holder can always destroy their own badge).

## Transactions

| Transaction | Inputs | Outputs | Mint |
|---|---|---|---|
| Create event | seed UTxO | event script: Event NFT + `EventDatum` | +1 Event NFT |
| Register | attendee wallet | vault: `deposit + ticket_price` + `SeatDatum` | |
| Claim | seat (`Claim`); ref: event, Settings | attendee: deposit + badge; vault revenue (paid) | +1 badge |
| Sweep | seats (`Sweep`); ref: event, Settings | fee address + organizer (free) or revenue (paid) | |
| Cancel | event (`Cancel`) | event script: NFT + `Cancelled` datum | |
| Refund | seats (`Refund`); ref: event | attendee: full amount | |
| Settle | revenue UTxOs (`Settle`); ref: event, Settings | fee address; vesting lock | |
| Claim payout | vesting UTxO (contracts-library) | beneficiary | |

## Invariants

1. A seat's value leaves the vault only through Claim, Sweep, Refund or Settle.
2. Claim, Sweep and Refund outputs are tagged with the spent seat's output
   reference, so one output can never satisfy two seats (double satisfaction).
3. At most one badge per attendee per event exists from SeatLock claims.
4. After cancellation, every seat is refundable in full; no badge can be minted
   and nothing can be swept.
5. The platform never receives more than the fee rates written in the event
   record.
6. The scanner key can approve check-ins but cannot move funds.
7. Time is read only from the transaction validity range.

## Known limitations (v1)

- An organizer who sells tickets, never runs the event and does not cancel
  receives no-show money after the deadline. Planned: an organizer bond and a
  minimum-attendance rule.
- Registration is not validated on-chain (Cardano does not run a script when
  funds are locked); malformed seats can only be refunded to their owner.
- Capacity limits are enforced off-chain.
