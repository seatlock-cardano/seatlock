use aiken/builtin
use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use aiken/interval
use cardano/address.{Script, VerificationKey, from_script}
use cardano/assets.{PolicyId, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, resolve_input,
}
use seatlock/event_record
use seatlock/fixtures.{
  ada, admin_key, attendee_key, badge_input, deadline, end, event_id,
  event_input, free_event, inline, organizer_key, paid_event, pay, periods, ref,
  start, stranger_key, tx_at, vault_hash, with_guests, with_status,
}
use seatlock/types.{
  Active, Cancel, Cancelled, Confirm, Confirmed, Decide, EventDatum,
  EventRedeemer, InfoDatum, Periods, Register, Report, SeatDatum, Unregister,
  UpdateDetails, UpdateScanner,
}
use seatlock/validity

/// Holds an event's record. The record can be changed but never removed, because
/// every seat needs it to be claimed, swept or refunded.
///
/// `vault` holds the seats and mints the badges. `admin` decides events that
/// cannot confirm themselves.
validator event(
  vault: ScriptHash,
  admin: VerificationKeyHash,
  periods: Periods,
) {
  spend(
    datum: Option<Data>,
    redeemer: EventRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(data) = datum
    let own = resolve_input(tx.inputs, own_ref)
    let signed = fn(key) { list.has(tx.extra_signatories, key) }
    if data is record: EventDatum {
      spend_record(record, redeemer, own, vault, admin, periods, signed, tx)
    } else {
      // The details UTxO: only its organizer can move it, and it stays here.
      expect info: InfoDatum = data
      and {
        redeemer == UpdateDetails,
        signed(info.organizer),
        keeps(tx.outputs, own, data),
      }
    }
  }

  else(_) {
    fail
  }
}

fn spend_record(
  record: EventDatum,
  redeemer: EventRedeemer,
  own: Output,
  vault: ScriptHash,
  admin: VerificationKeyHash,
  periods: Periods,
  signed: fn(VerificationKeyHash) -> Bool,
  tx: Transaction,
) -> Bool {
  let first = fn() { validity.first_instant(tx.validity_range) }
  let last = fn() { validity.last_instant(tx.validity_range) }
  let updated = when redeemer is {
    UpdateScanner { key } -> {
      expect signed(record.organizer)
      expect event_record.is_scanner_key(key)
      EventDatum { ..record, scanner_key: key }
    }
    Cancel -> {
      expect signed(record.organizer)
      EventDatum { ..record, status: Cancelled }
    }
    Register { guest } -> {
      let event_id = own_event_id(own)
      expect and {
          signed(guest),
          last() < record.claim_deadline,
          !list.has(record.guests, guest),
          list.length(record.guests) < record.capacity,
          pays_seat(tx.outputs, record, event_id, vault, guest),
        }
      EventDatum { ..record, guests: [guest, ..record.guests] }
    }
    Report { guest } -> {
      expect and {
          signed(guest),
          list.has(record.guests, guest),
          !list.has(record.reports, guest),
          last() <= event_record.review_end(record, periods),
        }
      EventDatum { ..record, reports: [guest, ..record.reports] }
    }
    Confirm -> {
      let event_id = own_event_id(own)
      expect and {
          record.reports == [],
          is_decision_time(record, periods, first(), last()),
          event_record.has_attendance(
            event_record.attendance(
              event_id,
              record.guests,
              vault,
              tx.reference_inputs,
            ),
            list.length(record.guests),
          ),
        }
      EventDatum { ..record, status: Confirmed }
    }
    Decide { approve } -> {
      expect signed(admin)
      if approve {
        expect is_decision_time(record, periods, first(), last())
        EventDatum { ..record, status: Confirmed }
      } else {
        EventDatum { ..record, status: Cancelled }
      }
    }
    Unregister { guest } -> {
      expect and {
          signed(guest),
          list.has(record.guests, guest),
          last() < event_record.unregister_end(record),
        }
      // A report from someone who is no longer a guest no longer counts.
      EventDatum {
        ..record,
        guests: list.delete(record.guests, guest),
        reports: list.delete(record.reports, guest),
      }
    }
    UpdateDetails -> fail
  }
  and {
    record.status == Active,
    keeps(tx.outputs, own, updated),
  }
}

/// An output back at this UTxO's address, with at least its value, the given
/// datum, and no reference script.
fn keeps(outputs: List<Output>, own: Output, datum: Data) -> Bool {
  list.any(
    outputs,
    fn(output) {
      and {
        output.address == own.address,
        output.datum == InlineDatum(datum),
        output.reference_script == None,
        assets.match(output.value, own.value, >=),
      }
    },
  )
}

/// After the review period, and before refunds open.
fn is_decision_time(
  record: EventDatum,
  periods: Periods,
  first: Int,
  last: Int,
) -> Bool {
  and {
    first > event_record.review_end(record, periods),
    last <= event_record.decision_end(record, periods),
  }
}

/// The event id: the policy of the Event NFT this record holds.
fn own_event_id(own: Output) -> PolicyId {
  expect Some(event_id) = list.find(
    assets.policies(own.value),
    fn(policy) { event_record.has_event_nft(own.value, policy) },
  )
  event_id
}

/// A new seat for `guest`, holding exactly what the event charges.
fn pays_seat(
  outputs: List<Output>,
  record: EventDatum,
  event_id: PolicyId,
  vault: ScriptHash,
  guest: VerificationKeyHash,
) -> Bool {
  list.any(
    outputs,
    fn(output) {
      and {
        output.address.payment_credential == Script(vault),
        output.value == from_lovelace(record.deposit + record.ticket_price),
        output.reference_script == None,
        when output.datum is {
          InlineDatum(data) ->
            if data
            is SeatDatum { event_id: seat_event, attendee }: types.VaultDatum {
              and {
                seat_event == event_id,
                attendee.payment_credential == VerificationKey(guest),
              }
            } else {
              False
            }
          _ -> False
        },
      }
    },
  )
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------

const new_key =
  #"0909090909090909090909090909090909090909090909090909090909090909"

const guest_key = #"06060606060606060606060606060606060606060606060606060606"

const late_guest_key =
  #"07070707070707070707070707070707070707070707070707070707"

fn record_output(record: EventDatum) -> Output {
  event_input(record).output
}

fn update_tx(before: EventDatum, after: EventDatum) -> Transaction {
  Transaction {
    ..tx_at(interval.before(start - 1)),
    inputs: [event_input(before)],
    outputs: [record_output(after)],
    extra_signatories: [organizer_key],
  }
}

fn run(before: EventDatum, redeemer: EventRedeemer, tx: Transaction) -> Bool {
  let datum: Data = before
  event.spend(vault_hash, admin_key, periods, Some(datum), redeemer, ref(1), tx)
}

fn cancel_tx() -> Transaction {
  update_tx(free_event(), with_status(free_event(), Cancelled))
}

fn cancel(tx: Transaction) -> Bool {
  run(free_event(), Cancel, tx)
}

fn cancel_to(output: Output) -> Bool {
  cancel(Transaction { ..cancel_tx(), outputs: [output] })
}

fn cancelled_output() -> Output {
  record_output(with_status(free_event(), Cancelled))
}

fn rotated() -> EventDatum {
  EventDatum { ..free_event(), scanner_key: new_key }
}

test cancel_before_start() {
  cancel(cancel_tx())
}

test cancel_after_start() {
  cancel(Transaction { ..cancel_tx(), validity_range: interval.after(end) })
}

test rotate_scanner_key() {
  run(free_event(), UpdateScanner(new_key), update_tx(free_event(), rotated()))
}

test rotate_scanner_key_during_event() {
  run(
    free_event(),
    UpdateScanner(new_key),
    Transaction {
      ..update_tx(free_event(), rotated()),
      validity_range: interval.after(start),
    },
  )
}

test fail_cancel_unsigned() fail {
  cancel(Transaction { ..cancel_tx(), extra_signatories: [stranger_key] })
}

test fail_cancel_by_admin() fail {
  cancel(Transaction { ..cancel_tx(), extra_signatories: [admin_key] })
}

test fail_cancel_confirmed() fail {
  let confirmed = with_status(free_event(), Confirmed)
  run(
    confirmed,
    Cancel,
    update_tx(confirmed, with_status(free_event(), Cancelled)),
  )
}

test fail_cancel_takes_record() fail {
  cancel(Transaction { ..cancel_tx(), outputs: [] })
}

test fail_cancel_moves_record() fail {
  cancel_to(Output { ..cancelled_output(), address: from_script(vault_hash) })
}

test fail_cancel_takes_nft() fail {
  cancel_to(Output { ..cancelled_output(), value: from_lovelace(3 * ada) })
}

test fail_cancel_takes_ada() fail {
  cancel_to(
    Output {
      ..cancelled_output(),
      value: cancelled_output().value |> assets.add("", "", -1),
    },
  )
}

test fail_cancel_adds_script() fail {
  cancel_to(Output { ..cancelled_output(), reference_script: Some(vault_hash) })
}

test fail_cancel_stays_active() fail {
  cancel_to(record_output(free_event()))
}

test fail_cancel_changes_terms() fail {
  cancel_to(
    record_output(
      EventDatum { ..with_status(free_event(), Cancelled), deposit: 20 * ada },
    ),
  )
}

test fail_cancel_renames() fail {
  cancel_to(
    record_output(
      EventDatum { ..with_status(free_event(), Cancelled), name: "Renamed" },
    ),
  )
}

test fail_cancel_changes_seed() fail {
  cancel_to(
    record_output(
      EventDatum { ..with_status(free_event(), Cancelled), seed: ref(9) },
    ),
  )
}

test fail_cancel_clears_guests() fail {
  cancel_to(
    record_output(with_guests(with_status(free_event(), Cancelled), [])),
  )
}

test fail_cancel_twice() fail {
  let cancelled = with_status(free_event(), Cancelled)
  run(cancelled, Cancel, update_tx(cancelled, cancelled))
}

test fail_reactivate() fail {
  let cancelled = with_status(free_event(), Cancelled)
  run(cancelled, UpdateScanner(new_key), update_tx(cancelled, rotated()))
}

test fail_rotate_after_cancel() fail {
  let cancelled = with_status(free_event(), Cancelled)
  run(
    cancelled,
    UpdateScanner(new_key),
    update_tx(cancelled, with_status(rotated(), Cancelled)),
  )
}

test fail_rotate_unsigned() fail {
  run(
    free_event(),
    UpdateScanner(new_key),
    Transaction { ..update_tx(free_event(), rotated()), extra_signatories: [] },
  )
}

test fail_rotate_to_short_key() fail {
  run(
    free_event(),
    UpdateScanner(#"01"),
    update_tx(free_event(), EventDatum { ..free_event(), scanner_key: #"01" }),
  )
}

test fail_rotate_changes_organizer() fail {
  run(
    free_event(),
    UpdateScanner(new_key),
    update_tx(free_event(), EventDatum { ..rotated(), organizer: stranger_key }),
  )
}

test fail_rotate_adds_guest() fail {
  run(
    free_event(),
    UpdateScanner(new_key),
    update_tx(free_event(), with_guests(rotated(), [guest_key, attendee_key])),
  )
}

// ------------------------------------------------------------------- Register

fn guest_address(key: VerificationKeyHash) -> address.Address {
  address.from_verification_key(key)
}

fn seat_for(
  _record: EventDatum,
  key: VerificationKeyHash,
  lovelace: Int,
) -> Output {
  pay(
    from_script(vault_hash),
    from_lovelace(lovelace),
    inline(SeatDatum { event_id, attendee: guest_address(key) }),
  )
}

/// `guest_key` registers for the free event, which `attendee_key` already
/// joined.
fn register_tx(record: EventDatum) -> Transaction {
  Transaction {
    ..tx_at(interval.between(0, deadline - 1)),
    inputs: [event_input(record)],
    outputs: [
      record_output(with_guests(record, [guest_key, ..record.guests])),
      seat_for(record, guest_key, record.deposit + record.ticket_price),
    ],
    extra_signatories: [guest_key],
  }
}

fn register(record: EventDatum, tx: Transaction) -> Bool {
  run(record, Register(guest_key), tx)
}

/// Replace the seat output.
fn with_seat(tx: Transaction, seat: Output) -> Transaction {
  expect [record, ..] = tx.outputs
  Transaction { ..tx, outputs: [record, seat] }
}

test register_free() {
  register(free_event(), register_tx(free_event()))
}

test register_paid() {
  register(paid_event(), register_tx(paid_event()))
}

test register_first_guest() {
  let record = with_guests(free_event(), [])
  register(record, register_tx(record))
}

test register_with_stake_key() {
  let seat = seat_for(free_event(), guest_key, 10 * ada)
  register(
    free_event(),
    with_seat(
      register_tx(free_event()),
      Output {
        ..seat,
        datum: inline(
          SeatDatum {
            event_id,
            attendee: guest_address(guest_key)
              |> address.with_delegation_key(stranger_key),
          },
        ),
      },
    ),
  )
}

test register_adds_record_ada() {
  let tx = register_tx(free_event())
  expect [record, seat] = tx.outputs
  register(
    free_event(),
    Transaction {
      ..tx,
      outputs: [
        Output { ..record, value: assets.add(record.value, "", "", 1 * ada) },
        seat,
      ],
    },
  )
}

test fail_register_twice() fail {
  let record = with_guests(free_event(), [guest_key])
  register(
    record,
    Transaction {
      ..register_tx(record),
      outputs: [
        record_output(with_guests(record, [guest_key, guest_key])),
        seat_for(record, guest_key, 10 * ada),
      ],
    },
  )
}

test fail_register_when_full() fail {
  let record = EventDatum { ..free_event(), capacity: 1 }
  register(record, register_tx(record))
}

test fail_register_unsigned() fail {
  register(
    free_event(),
    Transaction { ..register_tx(free_event()), extra_signatories: [] },
  )
}

test fail_register_someone_else() fail {
  register(
    free_event(),
    Transaction {
      ..register_tx(free_event()),
      extra_signatories: [late_guest_key],
    },
  )
}

test fail_register_at_deadline() fail {
  register(
    free_event(),
    Transaction {
      ..register_tx(free_event()),
      validity_range: interval.between(0, deadline),
    },
  )
}

test fail_register_without_end_time() fail {
  register(
    free_event(),
    Transaction {
      ..register_tx(free_event()),
      validity_range: interval.after(0),
    },
  )
}

test fail_register_cancelled() fail {
  let record = with_status(free_event(), Cancelled)
  register(record, register_tx(record))
}

test fail_register_without_seat() fail {
  let tx = register_tx(free_event())
  expect [record, ..] = tx.outputs
  register(free_event(), Transaction { ..tx, outputs: [record] })
}

test fail_register_short_seat() fail {
  register(
    free_event(),
    with_seat(
      register_tx(free_event()),
      seat_for(free_event(), guest_key, 10 * ada - 1),
    ),
  )
}

test fail_register_overpaid_seat() fail {
  register(
    free_event(),
    with_seat(
      register_tx(free_event()),
      seat_for(free_event(), guest_key, 10 * ada + 1),
    ),
  )
}

test fail_register_seat_for_other_guest() fail {
  register(
    free_event(),
    with_seat(
      register_tx(free_event()),
      seat_for(free_event(), late_guest_key, 10 * ada),
    ),
  )
}

test fail_register_seat_for_other_event() fail {
  let seat = seat_for(free_event(), guest_key, 10 * ada)
  register(
    free_event(),
    with_seat(
      register_tx(free_event()),
      Output {
        ..seat,
        datum: inline(
          SeatDatum {
            event_id: #"abababababababababababababababababababababababababababab",
            attendee: guest_address(guest_key),
          },
        ),
      },
    ),
  )
}

test fail_register_seat_elsewhere() fail {
  register(
    free_event(),
    with_seat(
      register_tx(free_event()),
      Output {
        ..seat_for(free_event(), guest_key, 10 * ada),
        address: guest_address(guest_key),
      },
    ),
  )
}

test fail_register_seat_with_script() fail {
  register(
    free_event(),
    with_seat(
      register_tx(free_event()),
      Output {
        ..seat_for(free_event(), guest_key, 10 * ada),
        reference_script: Some(vault_hash),
      },
    ),
  )
}

test fail_register_appends_other_key() fail {
  let tx = register_tx(free_event())
  expect [_, seat] = tx.outputs
  register(
    free_event(),
    Transaction {
      ..tx,
      outputs: [
        record_output(with_guests(free_event(), [late_guest_key, attendee_key])),
        seat,
      ],
    },
  )
}

test fail_register_drops_guest() fail {
  let tx = register_tx(free_event())
  expect [_, seat] = tx.outputs
  register(
    free_event(),
    Transaction {
      ..tx,
      outputs: [record_output(with_guests(free_event(), [guest_key])), seat],
    },
  )
}

// --------------------------------------------------------------------- Report

fn reported(record: EventDatum, guests: List<VerificationKeyHash>) -> EventDatum {
  EventDatum { ..record, reports: guests }
}

fn report_tx() -> Transaction {
  Transaction {
    ..tx_at(interval.between(0, event_record.review_end(free_event(), periods))),
    inputs: [event_input(free_event())],
    outputs: [record_output(reported(free_event(), [attendee_key]))],
    extra_signatories: [attendee_key],
  }
}

fn report(tx: Transaction) -> Bool {
  run(free_event(), Report(attendee_key), tx)
}

test report_problem() {
  report(report_tx())
}

test fail_report_unsigned() fail {
  report(Transaction { ..report_tx(), extra_signatories: [stranger_key] })
}

test fail_report_by_stranger() fail {
  run(
    free_event(),
    Report(stranger_key),
    Transaction {
      ..report_tx(),
      outputs: [record_output(reported(free_event(), [stranger_key]))],
      extra_signatories: [stranger_key],
    },
  )
}

test fail_report_twice() fail {
  let record = reported(free_event(), [attendee_key])
  run(
    record,
    Report(attendee_key),
    Transaction {
      ..report_tx(),
      inputs: [event_input(record)],
      outputs: [record_output(reported(record, [attendee_key, attendee_key]))],
    },
  )
}

test fail_report_after_review() fail {
  report(
    Transaction {
      ..report_tx(),
      validity_range: interval.between(
        0,
        event_record.review_end(free_event(), periods) + 1,
      ),
    },
  )
}

test fail_report_without_end_time() fail {
  report(Transaction { ..report_tx(), validity_range: interval.after(0) })
}

test fail_report_confirmed() fail {
  let record = with_status(free_event(), Confirmed)
  run(
    record,
    Report(attendee_key),
    Transaction {
      ..report_tx(),
      inputs: [event_input(record)],
      outputs: [record_output(reported(record, [attendee_key]))],
    },
  )
}

// -------------------------------------------------------------------- Confirm

/// Five guests registered; `held` of them show their badge.
fn five_guests() -> List<VerificationKeyHash> {
  [attendee_key, guest_key, late_guest_key, stranger_key, organizer_key]
}

fn confirm_tx(record: EventDatum, badges: List<Input>) -> Transaction {
  Transaction {
    ..tx_at(
      interval.between(
        event_record.review_end(record, periods) + 1,
        event_record.decision_end(record, periods),
      ),
    ),
    inputs: [event_input(record)],
    reference_inputs: badges,
    outputs: [record_output(with_status(record, Confirmed))],
  }
}

fn confirm(record: EventDatum, tx: Transaction) -> Bool {
  run(record, Confirm, tx)
}

fn five() -> EventDatum {
  with_guests(free_event(), five_guests())
}

test confirm_three_of_five() {
  confirm(
    five(),
    confirm_tx(
      five(),
      [
        badge_input(0, [attendee_key, guest_key]),
        badge_input(1, [stranger_key]),
      ],
    ),
  )
}

test confirm_all_in_one_wallet() {
  confirm(five(), confirm_tx(five(), [badge_input(0, five_guests())]))
}

test confirm_without_guests() {
  let record = with_guests(free_event(), [])
  confirm(record, confirm_tx(record, []))
}

test confirm_paid() {
  let record = with_guests(paid_event(), five_guests())
  confirm(record, confirm_tx(record, [badge_input(0, five_guests())]))
}

/// The largest event, with the badges of the last 36 guests: each of the 24
/// who did not come is looked for among all 36 badges.
test confirm_sixty_guests() {
  let (record, tx) = sixty()
  confirm(record, tx)
}

fn sixty() -> (EventDatum, Transaction) {
  let guests = list.map(
    list.range(1, 60),
    fn(i) { builtin.integer_to_bytearray(True, 28, i) },
  )
  let record = EventDatum { ..free_event(), capacity: 60, guests }
  let held = list.drop(guests, 24)
  (
    record,
    confirm_tx(
      record,
      list.indexed_map(held, fn(i, guest) { badge_input(i, [guest]) }),
    ),
  )
}

test setup_only_sixty_guests() {
  let (record, tx) = sixty()
  record.capacity == 60 && tx.inputs != []
}

test fail_confirm_two_of_five() fail {
  confirm(
    five(),
    confirm_tx(five(), [badge_input(0, [attendee_key, guest_key])]),
  )
}

test fail_confirm_counts_a_badge_twice() fail {
  confirm(
    five(),
    confirm_tx(
      five(),
      [
        badge_input(0, [attendee_key, guest_key]),
        badge_input(1, [attendee_key]),
      ],
    ),
  )
}

test fail_confirm_with_badges_of_strangers() fail {
  confirm(
    five(),
    confirm_tx(
      five(),
      [badge_input(0, [attendee_key, guest_key, admin_key, #"0a0a"])],
    ),
  )
}

test fail_confirm_with_report() fail {
  let record = reported(five(), [guest_key])
  confirm(record, confirm_tx(record, [badge_input(0, five_guests())]))
}

test fail_confirm_during_review() fail {
  confirm(
    five(),
    Transaction {
      ..confirm_tx(five(), [badge_input(0, five_guests())]),
      validity_range: interval.between(
        event_record.review_end(five(), periods),
        event_record.decision_end(five(), periods),
      ),
    },
  )
}

test fail_confirm_after_decision_time() fail {
  confirm(
    five(),
    Transaction {
      ..confirm_tx(five(), [badge_input(0, five_guests())]),
      validity_range: interval.between(
        event_record.review_end(five(), periods) + 1,
        event_record.decision_end(five(), periods) + 1,
      ),
    },
  )
}

test fail_confirm_without_time_limit() fail {
  confirm(
    five(),
    Transaction {
      ..confirm_tx(five(), [badge_input(0, five_guests())]),
      validity_range: interval.after(
        event_record.review_end(five(), periods) + 1,
      ),
    },
  )
}

test fail_confirm_cancelled() fail {
  let record = with_status(five(), Cancelled)
  confirm(record, confirm_tx(record, [badge_input(0, five_guests())]))
}

test fail_confirm_stays_active() fail {
  let tx = confirm_tx(five(), [badge_input(0, five_guests())])
  confirm(five(), Transaction { ..tx, outputs: [record_output(five())] })
}

test fail_confirm_with_spent_badges() fail {
  let tx = confirm_tx(five(), [])
  confirm(
    five(),
    Transaction { ..tx, inputs: [badge_input(0, five_guests()), ..tx.inputs] },
  )
}

// --------------------------------------------------------------------- Decide

fn decide_tx(record: EventDatum, approve: Bool) -> Transaction {
  Transaction {
    ..confirm_tx(record, []),
    outputs: [
      record_output(
        with_status(
          record,
          if approve {
            Confirmed
          } else {
            Cancelled
          },
        ),
      ),
    ],
    extra_signatories: [admin_key],
  }
}

fn decide(record: EventDatum, approve: Bool, tx: Transaction) -> Bool {
  run(record, Decide(approve), tx)
}

test approve_reported_event() {
  let record = reported(five(), [guest_key])
  decide(record, True, decide_tx(record, True))
}

test approve_low_attendance() {
  decide(five(), True, decide_tx(five(), True))
}

test reject_event() {
  let record = reported(five(), [guest_key])
  decide(record, False, decide_tx(record, False))
}

test reject_before_start() {
  decide(
    five(),
    False,
    Transaction {
      ..decide_tx(five(), False),
      validity_range: interval.before(start),
    },
  )
}

test fail_approve_unsigned() fail {
  decide(
    five(),
    True,
    Transaction {
      ..decide_tx(five(), True),
      extra_signatories: [organizer_key],
    },
  )
}

test fail_reject_unsigned() fail {
  decide(
    five(),
    False,
    Transaction {
      ..decide_tx(five(), False),
      extra_signatories: [organizer_key],
    },
  )
}

test fail_approve_during_review() fail {
  decide(
    five(),
    True,
    Transaction {
      ..decide_tx(five(), True),
      validity_range: interval.between(start, end),
    },
  )
}

test fail_approve_after_decision_time() fail {
  decide(
    five(),
    True,
    Transaction {
      ..decide_tx(five(), True),
      validity_range: interval.after(
        event_record.decision_end(five(), periods) + 1,
      ),
    },
  )
}

test fail_reject_confirmed() fail {
  let record = with_status(five(), Confirmed)
  decide(record, False, decide_tx(record, False))
}

test fail_approve_marks_cancelled() fail {
  decide(
    five(),
    True,
    Transaction {
      ..decide_tx(five(), True),
      outputs: decide_tx(five(), False).outputs,
    },
  )
}

test fail_reject_takes_record() fail {
  decide(five(), False, Transaction { ..decide_tx(five(), False), outputs: [] })
}

// -------------------------------------------------------------------- Details

fn info_input() -> Input {
  Input {
    output_reference: ref(2),
    output: pay(
      from_script(#"20202020202020202020202020202020202020202020202020202020"),
      from_lovelace(2 * ada)
        |> assets.add(event_id, event_record.info_token_name, 1),
      inline(InfoDatum { organizer: organizer_key }),
    ),
  }
}

fn details_tx() -> Transaction {
  Transaction {
    ..tx_at(interval.everything),
    inputs: [info_input()],
    outputs: [info_input().output],
    extra_signatories: [organizer_key],
  }
}

fn update_details(redeemer: EventRedeemer, tx: Transaction) -> Bool {
  let datum: Data = InfoDatum { organizer: organizer_key }
  event.spend(vault_hash, admin_key, periods, Some(datum), redeemer, ref(2), tx)
}

test update_details_any_time() {
  update_details(UpdateDetails, details_tx())
}

test fail_update_details_unsigned() fail {
  update_details(
    UpdateDetails,
    Transaction { ..details_tx(), extra_signatories: [stranger_key] },
  )
}

test fail_update_details_by_guest() fail {
  update_details(
    UpdateDetails,
    Transaction { ..details_tx(), extra_signatories: [attendee_key] },
  )
}

test fail_update_details_other_redeemer() fail {
  update_details(Cancel, details_tx())
}

test fail_update_details_takes_nft() fail {
  update_details(
    UpdateDetails,
    Transaction {
      ..details_tx(),
      outputs: [Output { ..info_input().output, value: from_lovelace(2 * ada) }],
    },
  )
}

test fail_update_details_changes_owner() fail {
  update_details(
    UpdateDetails,
    Transaction {
      ..details_tx(),
      outputs: [
        Output {
          ..info_input().output,
          datum: inline(InfoDatum { organizer: stranger_key }),
        },
      ],
    },
  )
}

test fail_update_details_on_record() fail {
  run(free_event(), UpdateDetails, update_tx(free_event(), free_event()))
}

// ---------------------------------------------------------------- Unregister

/// An event far enough ahead that its guests can still leave.
fn later() -> EventDatum {
  EventDatum {
    ..with_guests(free_event(), [stranger_key, attendee_key]),
    event_start: 200_000_000,
    event_end: 201_000_000,
    claim_deadline: 202_000_000,
  }
}

fn left(record: EventDatum) -> EventDatum {
  EventDatum { ..record, guests: [stranger_key], reports: [] }
}

fn unregister_tx(before: EventDatum, after: EventDatum) -> Transaction {
  Transaction {
    ..tx_at(interval.before(event_record.unregister_end(before) - 1)),
    inputs: [event_input(before)],
    outputs: [record_output(after)],
    extra_signatories: [attendee_key],
  }
}

fn unregister(before: EventDatum, tx: Transaction) -> Bool {
  run(before, Unregister(attendee_key), tx)
}

test unregister_a_day_before() {
  unregister(later(), unregister_tx(later(), left(later())))
}

test unregister_drops_their_report() {
  let before = reported(later(), [attendee_key])
  unregister(before, unregister_tx(before, left(later())))
}

test fail_unregister_at_the_notice() fail {
  unregister(
    later(),
    Transaction {
      ..unregister_tx(later(), left(later())),
      validity_range: interval.before(event_record.unregister_end(later())),
    },
  )
}

test fail_unregister_without_end() fail {
  unregister(
    later(),
    Transaction {
      ..unregister_tx(later(), left(later())),
      validity_range: interval.everything,
    },
  )
}

test fail_unregister_unsigned() fail {
  unregister(
    later(),
    Transaction {
      ..unregister_tx(later(), left(later())),
      extra_signatories: [organizer_key],
    },
  )
}

test fail_unregister_someone_else() fail {
  run(
    later(),
    Unregister(stranger_key),
    Transaction {
      ..unregister_tx(later(), EventDatum { ..later(), guests: [attendee_key] }),
      extra_signatories: [attendee_key],
    },
  )
}

test fail_unregister_not_a_guest() fail {
  let before = with_guests(later(), [stranger_key])
  unregister(before, unregister_tx(before, before))
}

test fail_unregister_keeping_the_guest() fail {
  unregister(later(), unregister_tx(later(), later()))
}

test fail_unregister_cancelled() fail {
  let before = with_status(later(), Cancelled)
  unregister(before, unregister_tx(before, left(before)))
}
