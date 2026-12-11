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
  Active
  Cancelled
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
  /// Returned to the attendee at check-in.
  deposit: Lovelace,
  /// 0 for free events.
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
  status: EventStatus,
}

pub type EventRedeemer {
  UpdateScanner { key: VerificationKey }
  Cancel
}

pub type VaultDatum {
  /// One registration: an attendee's deposit and ticket price.
  SeatDatum { event_id: EventId, attendee: Address }
  /// Ticket money earned from `seat`, waiting to be settled.
  RevenueDatum { event_id: EventId, seat: OutputReference }
}

pub type VaultRedeemer {
  /// Check in: the attendee gets the deposit back, and a badge if approved.
  Claim { signature: Signature, mint_badge: Bool }
  /// Forfeit a no-show's seat.
  Sweep
  /// Return a seat to its attendee.
  Refund
  /// Pay out an event's revenue.
  Settle
}
