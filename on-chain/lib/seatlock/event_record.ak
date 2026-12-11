//// The event record: what makes one valid, and how other scripts find it.

use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Script, VerificationKey}
use cardano/assets.{Assets, PolicyId}
use cardano/transaction.{InlineDatum, Input}
use seatlock/types.{Active, EventDatum, EventId}

/// The asset name of every Event NFT. The policy id tells events apart.
pub const token_name = "event"

/// The least an output we pay out must be able to hold: 2 ADA.
pub const min_lovelace = 2_000_000

pub const max_bps = 10_000

pub const max_name_length = 64

pub fn has_event_nft(value: Assets, event_id: PolicyId) -> Bool {
  assets.quantity_of(value, event_id, token_name) == 1
}

/// Read an event's record from the reference inputs. Fails if it is absent.
pub fn read(reference_inputs: List<Input>, event_id: EventId) -> EventDatum {
  expect Some(record) = list.find(
    reference_inputs,
    fn(input) { has_event_nft(input.output.value, event_id) },
  )
  expect InlineDatum(data) = record.output.datum
  expect event: EventDatum = data
  event
}

pub fn is_scanner_key(key: ByteArray) -> Bool {
  bytearray.length(key) == 32
}

/// The rules a new event must meet.
pub fn is_well_formed(event: EventDatum) -> Bool {
  let beneficiary = when event.beneficiary is {
    VerificationKey(hash) -> hash
    Script(hash) -> hash
  }
  let name_length = bytearray.length(event.name)
  and {
    name_length > 0,
    name_length <= max_name_length,
    bytearray.length(event.organizer) == 28,
    bytearray.length(beneficiary) == 28,
    is_scanner_key(event.scanner_key),
    event.deposit >= min_lovelace,
    event.ticket_price == 0 || event.ticket_price >= min_lovelace,
    event.event_start < event.event_end,
    event.event_start < event.claim_deadline,
    is_bps(event.forfeit_fee_bps),
    is_bps(event.revenue_fee_bps),
    event.settle_delay >= 0,
    event.vesting_duration > 0,
    event.status == Active,
  }
}

fn is_bps(value: Int) -> Bool {
  value >= 0 && value <= max_bps
}
