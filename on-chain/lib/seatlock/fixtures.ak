//// Test data: one free and one paid event, and one seat. Each validator's tests
//// build a valid transaction from these and then change one thing.

use aiken/interval
use cardano/address.{
  Address, VerificationKey, from_script, from_verification_key,
}
use cardano/assets.{Assets, from_lovelace}
use cardano/transaction.{
  Datum, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  ValidityRange, placeholder,
}
use seatlock/event_record
use seatlock/types.{Active, EventDatum, EventStatus, RevenueDatum, SeatDatum}

pub const ada = 1_000_000

// The spec's approval message example.
pub const event_id = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const attendee_key =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const seat_ref =
  OutputReference {
    transaction_id: #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    output_index: 259,
  }

pub const scanner_key =
  #"8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c"

pub const approval_with_badge =
  #"e21cc6d16255a5629c34895cc8de0dd5dc69fd7bf7f62437449f73c0b0eb28b2706de2041dbcfbd142e278c0ae0ff5dc295878d99d6313e88cfc8aebc7adc600"

pub const approval_without_badge =
  #"052573d7ffa3ec65e5ba00674e618d52e1c6430b839c431cbba3acfc3c31725ebd50364ee033986f86660f88ded7b2595d2d3533844d1f0d5381d396a805ff07"

pub const other_event_id =
  #"abababababababababababababababababababababababababababab"

pub const organizer_key =
  #"01010101010101010101010101010101010101010101010101010101"

pub const beneficiary_key =
  #"02020202020202020202020202020202020202020202020202020202"

pub const platform_key =
  #"03030303030303030303030303030303030303030303030303030303"

pub const stranger_key =
  #"04040404040404040404040404040404040404040404040404040404"

pub const vault_hash =
  #"10101010101010101010101010101010101010101010101010101010"

pub const event_hash =
  #"20202020202020202020202020202020202020202020202020202020"

pub const vesting_hash =
  #"30303030303030303030303030303030303030303030303030303030"

pub const start = 1_000_000

pub const end = 2_000_000

pub const deadline = 3_000_000

pub const settle_delay = 500_000

pub const vesting_duration = 7_000_000

pub fn attendee() -> Address {
  from_verification_key(attendee_key)
    |> address.with_delegation_key(attendee_key)
}

pub fn free_event() -> EventDatum {
  EventDatum {
    seed: ref(0),
    name: "Cardano Meetup",
    organizer: organizer_key,
    beneficiary: VerificationKey(beneficiary_key),
    scanner_key,
    deposit: 10 * ada,
    ticket_price: 0,
    event_start: start,
    event_end: end,
    claim_deadline: deadline,
    forfeit_fee_bps: 1_000,
    revenue_fee_bps: 200,
    settle_delay,
    vesting_duration,
    status: Active,
  }
}

pub fn paid_event() -> EventDatum {
  EventDatum { ..free_event(), deposit: 2 * ada, ticket_price: 40 * ada }
}

pub fn with_status(event: EventDatum, status: EventStatus) -> EventDatum {
  EventDatum { ..event, status }
}

pub fn ref(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    output_index: index,
  }
}

pub fn inline(data: Data) -> Datum {
  InlineDatum(data)
}

pub fn pay(to: Address, value: Assets, datum: Datum) -> Output {
  Output { address: to, value, datum, reference_script: None }
}

pub fn wallet_input() -> Input {
  Input {
    output_reference: ref(0),
    output: pay(
      from_verification_key(stranger_key),
      from_lovelace(100 * ada),
      NoDatum,
    ),
  }
}

/// The event record as a reference input.
pub fn event_input(event: EventDatum) -> Input {
  Input {
    output_reference: ref(1),
    output: pay(
      from_script(event_hash),
      from_lovelace(3 * ada)
        |> assets.add(event_id, event_record.token_name, 1),
      inline(event),
    ),
  }
}

pub fn seat_input(reference: OutputReference, value: Assets) -> Input {
  Input {
    output_reference: reference,
    output: pay(
      from_script(vault_hash),
      value,
      inline(SeatDatum { event_id, attendee: attendee() }),
    ),
  }
}

pub fn revenue_output(lovelace: Int, seat: OutputReference) -> Output {
  pay(
    from_script(vault_hash),
    from_lovelace(lovelace),
    inline(RevenueDatum { event_id, seat }),
  )
}

pub fn revenue_input(reference: OutputReference, lovelace: Int) -> Input {
  Input {
    output_reference: reference,
    output: revenue_output(lovelace, reference),
  }
}

pub fn tx_at(validity_range: ValidityRange) -> Transaction {
  Transaction { ..placeholder, validity_range }
}

pub fn during_check_in() -> ValidityRange {
  interval.between(start, deadline)
}
