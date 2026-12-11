//// The rules for spending a vault UTxO. `validators/vault.ak` chooses which one
//// applies.

use aiken/builtin
use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash, Signature, VerificationKeyHash, blake2b_256}
use aiken/primitive/bytearray
use cardano/address.{Address, Script, VerificationKey, from_script}
use cardano/assets.{AssetName, Lovelace, PolicyId}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting
use seatlock/event_record
use seatlock/types.{
  Active, Cancelled, EventDatum, EventId, RevenueDatum, VaultDatum,
}
use seatlock/validity

/// How long after vesting ends the organizer can recover an unclaimed payout:
/// 30 days.
pub const recovery_delay = 2_592_000_000

/// A seat being spent.
pub type Seat {
  reference: OutputReference,
  output: Output,
  event_id: EventId,
  attendee: Address,
}

// ---------------------------------------------------------------- Seat facts

/// A seat is well-formed if it holds exactly what the event charges. Any other
/// seat is not a valid registration and can only be refunded.
pub fn is_well_formed(seat: Seat, event: EventDatum) -> Bool {
  and {
    seat.output.value == assets.from_lovelace(
      event.deposit + event.ticket_price,
    ),
    seat.output.reference_script == None,
  }
}

/// The message a door scanner signs to approve one seat's check-in.
pub fn approval_message(
  event_id: EventId,
  attendee: VerificationKeyHash,
  seat: OutputReference,
  mint_badge: Bool,
) -> ByteArray {
  let flag = if mint_badge {
    #"01"
  } else {
    #"00"
  }
  event_id
    |> bytearray.concat(attendee)
    |> bytearray.concat(seat.transaction_id)
    |> bytearray.concat(
        builtin.integer_to_bytearray(True, 2, seat.output_index),
      )
    |> bytearray.concat(flag)
}

/// The asset name of an attendee's badge for an event.
pub fn badge_name(event_id: EventId, attendee: VerificationKeyHash) -> AssetName {
  blake2b_256(bytearray.concat(event_id, attendee))
}

pub fn share(amount: Lovelace, bps: Int) -> Lovelace {
  amount * bps / event_record.max_bps
}

// -------------------------------------------------------------------- Actions

/// Check in. Never paused, so a pause cannot make an attendee miss the deadline.
pub fn can_claim(
  seat: Seat,
  event: EventDatum,
  vault: ScriptHash,
  signature: Signature,
  mint_badge: Bool,
  tx: Transaction,
) -> Bool {
  expect VerificationKey(attendee) = seat.attendee.payment_credential
  let badge = badge_name(seat.event_id, attendee)
  let minted = tx.mint |> assets.tokens(vault) |> dict.to_pairs
  and {
    is_well_formed(seat, event),
    event.status == Active,
    validity.first_instant(tx.validity_range) >= event.event_start,
    validity.last_instant(tx.validity_range) <= event.claim_deadline,
    crypto.verify_ed25519_signature(
      event.scanner_key,
      approval_message(seat.event_id, attendee, seat.reference, mint_badge),
      signature,
    ),
    if mint_badge {
      minted == [Pair(badge, 1)]
    } else {
      minted == []
    },
    list.any(
      tx.outputs,
      fn(output) {
        and {
          output.address == seat.attendee,
          is_tagged(output, seat),
          assets.lovelace_of(output.value) >= event.deposit,
          !mint_badge || assets.quantity_of(output.value, vault, badge) == 1,
        }
      },
    ),
    event.ticket_price == 0 || moves_to_revenue(
      tx.outputs,
      seat,
      vault,
      event.ticket_price,
    ),
  }
}

/// Forfeit a no-show's seat. The caller checks the pause.
pub fn can_sweep(
  seat: Seat,
  event: EventDatum,
  vault: ScriptHash,
  fee_address: Address,
  tx: Transaction,
) -> Bool {
  let total = event.deposit + event.ticket_price
  and {
    is_well_formed(seat, event),
    event.status == Active,
    list.has(tx.extra_signatories, event.organizer),
    validity.first_instant(tx.validity_range) > event.claim_deadline,
    if event.ticket_price == 0 {
      let fee = share(total, event.forfeit_fee_bps)
      let is_organizer = fn(address: Address) {
        address.payment_credential == VerificationKey(event.organizer)
      }
      and {
        pays(tx.outputs, fn(address) { address == fee_address }, fee, seat),
        pays(tx.outputs, is_organizer, total - fee, seat),
      }
    } else {
      moves_to_revenue(tx.outputs, seat, vault, total)
    },
  }
}

/// Return a seat to its attendee. Anyone can submit this, and it is never
/// paused.
pub fn can_refund(seat: Seat, event: EventDatum, tx: Transaction) -> Bool {
  let is_signed = when seat.attendee.payment_credential is {
    VerificationKey(attendee) -> list.has(tx.extra_signatories, attendee)
    Script(_) -> False
  }
  and {
    event.status == Cancelled || !is_well_formed(seat, event),
    is_signed || list.any(
      tx.outputs,
      fn(output) {
        and {
          output.address == seat.attendee,
          is_tagged(output, seat),
          assets.match(output.value, seat.output.value, >=),
        }
      },
    ),
  }
}

/// Pay out revenue: the platform's fee, and the rest into linear vesting. The
/// caller checks the pause.
pub fn can_settle(
  event_id: EventId,
  event: EventDatum,
  vault: ScriptHash,
  fee_address: Address,
  vesting_script: ScriptHash,
  tx: Transaction,
) -> Bool {
  let total = revenue_spent(tx, vault, event_id)
  let fee = share(total, event.revenue_fee_bps)
  let start_time = validity.first_instant(tx.validity_range)
  let end_time = start_time + event.vesting_duration
  let payout: Data = VestingDatum {
    beneficiary: event.beneficiary,
    locker: VerificationKey(event.organizer),
    vesting: [
      VestedAsset {
        policy: assets.ada_policy_id,
        name: assets.ada_asset_name,
        total: total - fee,
      },
    ],
    start_time,
    end_time,
    recovery_time: end_time + recovery_delay,
  }
  and {
    list.has(tx.extra_signatories, event.organizer),
    start_time >= event.event_end + event.settle_delay,
    fee == 0 || list.any(
      tx.outputs,
      fn(output) {
        output.address == fee_address && assets.lovelace_of(output.value) >= fee
      },
    ),
    list.any(
      tx.outputs,
      fn(output) {
        and {
          output.address == from_script(vesting_script),
          output.datum == InlineDatum(payout),
          assets.lovelace_of(output.value) >= total - fee,
        }
      },
    ),
  }
}

/// The lovelace a settlement spends. Fails if the transaction spends anything
/// from the vault other than this event's revenue, so its outputs cannot also
/// satisfy a seat or another event.
fn revenue_spent(
  tx: Transaction,
  vault: ScriptHash,
  event_id: EventId,
) -> Lovelace {
  list.foldl(
    tx.inputs,
    0,
    fn(input, total) {
      if input.output.address.payment_credential == Script(vault) {
        expect InlineDatum(data) = input.output.datum
        expect datum: VaultDatum = data
        expect RevenueDatum { event_id: revenue_event, .. } = datum
        expect revenue_event == event_id
        total + assets.lovelace_of(input.output.value)
      } else {
        total
      }
    },
  )
}

// -------------------------------------------------------------------- Outputs

/// Tagging an output with the seat it pays for stops one output from counting
/// for two seats.
fn is_tagged(output: Output, seat: Seat) -> Bool {
  let tag: Data = seat.reference
  output.datum == InlineDatum(tag)
}

fn pays(
  outputs: List<Output>,
  recipient: fn(Address) -> Bool,
  amount: Lovelace,
  seat: Seat,
) -> Bool {
  amount == 0 || list.any(
    outputs,
    fn(output) {
      and {
        recipient(output.address),
        is_tagged(output, seat),
        assets.lovelace_of(output.value) >= amount,
      }
    },
  )
}

/// Revenue outputs hold only ada and no script, so nobody can make them costly
/// or impossible to settle.
fn moves_to_revenue(
  outputs: List<Output>,
  seat: Seat,
  vault: PolicyId,
  amount: Lovelace,
) -> Bool {
  let datum: Data = RevenueDatum {
    event_id: seat.event_id,
    seat: seat.reference,
  }
  list.any(
    outputs,
    fn(output) {
      let lovelace = assets.lovelace_of(output.value)
      and {
        output.address == from_script(vault),
        output.datum == InlineDatum(datum),
        lovelace >= amount,
        output.value == assets.from_lovelace(lovelace),
        output.reference_script == None,
      }
    },
  )
}
