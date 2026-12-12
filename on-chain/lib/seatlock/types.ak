//// On-chain data. The off-chain code binds to these shapes through the
//// blueprint. See spec/seatlock.md.

use aiken/crypto.{Signature, VerificationKey, VerificationKeyHash}
use cardano/address.{Address, Credential}
use cardano/assets.{Lovelace, PolicyId}
use cardano/transaction.{OutputReference}

/// The policy id of an event's NFT. It identifies the event.
pub type EventId =
  PolicyId

/// POSIX time in milliseconds.
pub type Time =
  Int

pub type EventStatus {
  /// Open, or waiting to be confirmed.
  Active
  /// Called off by the organizer or rejected by the admin: every seat, and any
  /// ticket money, goes back to its attendee.
  Cancelled
  /// Proven held: no-shows can be swept and revenue settled.
  Confirmed
}

/// How long guests can report a problem after check-in closes, and how long
/// the admin then has to decide, in milliseconds. Fixed when SeatLock is
/// deployed: 24 hours and 7 days on public networks.
pub type Periods {
  review: Int,
  decision: Int,
}

/// The public record of an event, held at the `event` script.
pub type EventDatum {
  /// The output spent to create the event. Deriving the event id from it proves
  /// the event is genuine.
  seed: OutputReference,
  /// Shown to attendees. UTF-8.
  name: ByteArray,
  organizer: VerificationKeyHash,
  /// Receives the vested payout.
  beneficiary: Credential,
  /// The key that signs check-in approvals.
  scanner_key: VerificationKey,
  /// Returned to the attendee at check-in. Free events only: 0 when there is a
  /// ticket price.
  deposit: Lovelace,
  /// 0 for free events. A no-show loses it.
  ticket_price: Lovelace,
  /// Check-in opens and cancelling closes.
  event_start: Time,
  event_end: Time,
  /// Check-in closes.
  claim_deadline: Time,
  /// The platform's share of forfeited deposits (free events), in basis points.
  forfeit_fee_bps: Int,
  /// The platform's share of revenue (paid events), in basis points.
  revenue_fee_bps: Int,
  /// Time from `event_end` until revenue can be settled.
  settle_delay: Int,
  /// How long the payout takes to vest.
  vesting_duration: Int,
  /// The most guests who can register.
  capacity: Int,
  /// The key hash of every guest who registered, newest first. One seat each.
  guests: List<VerificationKeyHash>,
  /// The guests who reported a problem, newest first.
  reports: List<VerificationKeyHash>,
  status: EventStatus,
}

/// The datum of an event's details UTxO, which holds the Info NFT. What the
/// organizer tells people about the event travels as metadata of the
/// transaction that made this UTxO, and only the organizer can make one.
pub type InfoDatum {
  organizer: VerificationKeyHash,
}

pub type EventRedeemer {
  UpdateScanner { key: VerificationKey }
  Cancel
  /// Add a guest to the list, with their seat.
  Register { guest: VerificationKeyHash }
  /// A guest says something went wrong. The admin then decides.
  Report { guest: VerificationKeyHash }
  /// Enough guests checked in and nobody reported a problem. Anyone can send it.
  Confirm
  /// The admin's decision on an event that could not confirm itself.
  Decide { approve: Bool }
  /// Spend the details UTxO, to publish new details.
  UpdateDetails
  /// A guest gives up their seat, at least a day before the event. The vault
  /// then refunds it: its attendee is no longer a guest.
  Unregister { guest: VerificationKeyHash }
}

pub type VaultDatum {
  /// One registration: an attendee's deposit and ticket price.
  SeatDatum { event_id: EventId, attendee: Address }
  /// Ticket money from `seat`, waiting to be settled. Goes back to `attendee`
  /// if the event is cancelled.
  RevenueDatum { event_id: EventId, seat: OutputReference, attendee: Address }
}

/// How a door scanner let a guest in.
pub type Approval {
  /// The door scanned this guest's ticket.
  ForSeat { signature: Signature }
  /// The guest scanned the door's code, made at `time`.
  AtDoor { time: Time, signature: Signature }
}

pub type VaultRedeemer {
  /// Check in: the attendee gets the deposit back, and a badge.
  Claim { approval: Approval }
  /// Forfeit a no-show's seat.
  Sweep
  /// Return a seat, or ticket money, to its attendee.
  Refund
  /// Pay out an event's revenue.
  Settle
}
