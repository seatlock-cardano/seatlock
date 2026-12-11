use aiken/collection/list
use aiken/interval
use cardano/address.{from_script}
use cardano/assets.{from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, resolve_input,
}
use seatlock/event_record
use seatlock/fixtures.{
  ada, event_input, free_event, organizer_key, ref, start, stranger_key, tx_at,
  vault_hash, with_status,
}
use seatlock/types.{
  Active, Cancel, Cancelled, EventDatum, EventRedeemer, UpdateScanner,
}
use seatlock/validity

/// Holds an event's record. The record can be changed but never removed, because
/// every seat needs it to be claimed, swept or refunded.
validator event {
  spend(
    datum: Option<EventDatum>,
    redeemer: EventRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(record) = datum
    let own = resolve_input(tx.inputs, own_ref)
    let updated = when redeemer is {
      UpdateScanner { key } -> {
        expect event_record.is_scanner_key(key)
        EventDatum { ..record, scanner_key: key }
      }
      Cancel -> {
        expect validity.last_instant(tx.validity_range) < record.event_start
        EventDatum { ..record, status: Cancelled }
      }
    }
    let updated_data: Data = updated
    and {
      record.status == Active,
      list.has(tx.extra_signatories, record.organizer),
      list.any(
        tx.outputs,
        fn(output) {
          and {
            output.address == own.address,
            output.datum == InlineDatum(updated_data),
            output.reference_script == None,
            assets.match(output.value, own.value, >=),
          }
        },
      ),
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------

const new_key =
  #"0909090909090909090909090909090909090909090909090909090909090909"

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
  event.spend(Some(before), redeemer, ref(1), tx)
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

test fail_cancel_at_start() fail {
  cancel(Transaction { ..cancel_tx(), validity_range: interval.before(start) })
}

test fail_cancel_without_time_limit() fail {
  cancel(Transaction { ..cancel_tx(), validity_range: interval.everything })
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
