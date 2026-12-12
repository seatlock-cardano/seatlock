//// The event record: what makes one valid, how other scripts find it, and its
//// timeline.

use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash, blake2b_256}
use aiken/primitive/bytearray
use cardano/address.{Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{InlineDatum, Input}
use seatlock/types.{Active, EventDatum, EventId, Periods, Time}

/// The asset name of every Event NFT. The policy id tells events apart.
pub const token_name = "event"

/// The asset name of every Info NFT, which marks an event's details UTxO.
pub const info_token_name = "info"

/// The least an output we pay out must be able to hold: 2 ADA.
pub const min_lovelace = 2_000_000

pub const max_bps = 10_000

pub const max_name_length = 64

/// The most guests an event can take, so that confirming it fits in one
/// transaction's budget.
pub const max_capacity = 60

/// The share of registered guests who must check in for an event to confirm
/// itself: 60%.
pub const attendance_bps = 6_000

/// The periods on public networks: guests can report for 24 hours after
/// check-in closes, then the admin has 7 days to decide. Past that, an event
/// that is still not confirmed refunds everyone.
pub const public_periods = Periods { review: 86_400_000, decision: 604_800_000 }

/// How long before the event a guest must give up their seat: a day, so the
/// organizer can still offer it to someone else.
pub const unregister_notice = 86_400_000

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
    // A free event takes a deposit; a paid one takes only the ticket price.
    if event.ticket_price == 0 {
      event.deposit >= min_lovelace
    } else {
      event.deposit == 0 && event.ticket_price >= min_lovelace
    },
    event.event_start < event.event_end,
    event.event_start < event.claim_deadline,
    is_bps(event.forfeit_fee_bps),
    is_bps(event.revenue_fee_bps),
    event.settle_delay >= 0,
    event.vesting_duration > 0,
    event.capacity > 0,
    event.capacity <= max_capacity,
    event.guests == [],
    event.reports == [],
    event.status == Active,
  }
}

fn is_bps(value: Int) -> Bool {
  value >= 0 && value <= max_bps
}

// ------------------------------------------------------------------- Timeline

/// The last moment guests can report a problem.
pub fn review_end(event: EventDatum, periods: Periods) -> Time {
  event.claim_deadline + periods.review
}

/// The last moment the event can be confirmed. After it, an event that is still
/// `Active` refunds everyone.
pub fn decision_end(event: EventDatum, periods: Periods) -> Time {
  review_end(event, periods) + periods.decision
}

/// The last moment a guest can give up their seat. Before it, not at it.
pub fn unregister_end(event: EventDatum) -> Time {
  event.event_start - unregister_notice
}

// --------------------------------------------------------------------- Badges

/// The asset name of an attendee's badge for an event.
pub fn badge_name(event_id: EventId, attendee: VerificationKeyHash) -> AssetName {
  blake2b_256(bytearray.concat(event_id, attendee))
}

/// How many registered guests hold their badge for this event, among the
/// transaction's reference inputs. Only a check-in can mint a badge, and each
/// guest counts once.
pub fn attendance(
  event_id: EventId,
  guests: List<VerificationKeyHash>,
  badge_policy: ScriptHash,
  reference_inputs: List<Input>,
) -> Int {
  let shown = list.foldl(
    reference_inputs,
    [],
    fn(input, names) {
      dict.foldl(
        assets.tokens(input.output.value, badge_policy),
        names,
        fn(name, quantity, names) {
          if quantity > 0 {
            [name, ..names]
          } else {
            names
          }
        },
      )
    },
  )
  list.count(guests, fn(guest) { list.has(shown, badge_name(event_id, guest)) })
}

/// Whether enough of the registered guests checked in.
pub fn has_attendance(attended: Int, registered: Int) -> Bool {
  attended * max_bps >= registered * attendance_bps
}

test sixty_percent() {
  and {
    has_attendance(3, 5),
    !has_attendance(2, 5),
    has_attendance(0, 0),
    has_attendance(60, 100),
    !has_attendance(59, 100),
  }
}
