use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/primitive/bytearray
use cardano/address.{from_script, from_verification_key}
use cardano/assets.{Assets, PolicyId, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, NoDatum, Output, OutputReference, Transaction, find_input,
  placeholder,
}
use seatlock/event_record
use seatlock/fixtures.{
  ada, attendee_key, event_hash, event_id, free_event, fresh, inline,
  other_event_id, paid_event, pay, ref, stranger_key, wallet_input,
}
use seatlock/types.{Cancelled, Confirmed, EventDatum, InfoDatum}

/// Creates one event. The policy id is the event's id: `seed` can be spent only
/// once, so only one Event NFT, and one Info NFT, can ever exist under it.
validator event_nft(event_script: ScriptHash, seed: OutputReference) {
  mint(_redeemer: Data, policy_id: PolicyId, tx: Transaction) {
    expect Some(_) = find_input(tx.inputs, seed)
    let holds_only = fn(output: Output, name: ByteArray) {
      and {
        output.address == from_script(event_script),
        output.value == assets.add(
          assets.from_lovelace(assets.lovelace_of(output.value)),
          policy_id,
          name,
          1,
        ),
        output.reference_script == None,
      }
    }
    expect Some(record_output) = list.find(
      tx.outputs,
      fn(output) { holds_only(output, event_record.token_name) },
    )
    expect InlineDatum(data) = record_output.datum
    expect record: EventDatum = data
    let info: Data = InfoDatum { organizer: record.organizer }
    and {
      dict.to_pairs(assets.tokens(tx.mint, policy_id)) == [
        Pair(event_record.token_name, 1),
        Pair(event_record.info_token_name, 1),
      ],
      record.seed == seed,
      event_record.is_well_formed(record),
      list.any(
        tx.outputs,
        fn(output) {
          holds_only(output, event_record.info_token_name) && output.datum == InlineDatum(
            info,
          )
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

/// 64 bytes, the most allowed.
const long_name =
  #"78787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878787878"

fn nft(quantity: Int) -> Assets {
  from_asset(event_id, event_record.token_name, quantity)
}

fn info_nft(quantity: Int) -> Assets {
  from_asset(event_id, event_record.info_token_name, quantity)
}

fn both() -> Assets {
  assets.merge(nft(1), info_nft(1))
}

fn info_output() -> Output {
  pay(
    from_script(event_hash),
    assets.merge(from_lovelace(2 * ada), info_nft(1)),
    inline(InfoDatum { organizer: free_event().organizer }),
  )
}

/// The record as created: nobody has registered yet.
fn record_output(record: EventDatum) -> Output {
  record_output_as_is(fresh(record))
}

fn record_output_as_is(record: EventDatum) -> Output {
  pay(
    from_script(event_hash),
    assets.merge(from_lovelace(3 * ada), nft(1)),
    inline(record),
  )
}

fn create_tx(record: EventDatum) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input()],
    mint: both(),
    outputs: [record_output(record), info_output()],
  }
}

fn run(tx: Transaction) -> Bool {
  event_nft.mint(event_hash, ref(0), Void, event_id, tx)
}

fn create(record: EventDatum) -> Bool {
  run(create_tx(record))
}

test create_free_event() {
  create(free_event())
}

test create_paid_event() {
  create(paid_event())
}

test create_at_lower_limits() {
  create(
    EventDatum {
      ..paid_event(),
      ticket_price: 2 * ada,
      forfeit_fee_bps: 0,
      revenue_fee_bps: 0,
      settle_delay: 0,
      vesting_duration: 1,
    },
  )
}

test create_at_upper_limits() {
  create(
    EventDatum {
      ..free_event(),
      name: long_name,
      forfeit_fee_bps: 10_000,
      revenue_fee_bps: 10_000,
      capacity: 60,
    },
  )
}

test fail_without_seed() fail {
  run(Transaction { ..create_tx(free_event()), inputs: [] })
}

test fail_two_nfts() fail {
  run(Transaction { ..create_tx(free_event()), mint: nft(2) })
}

test fail_wrong_name() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      mint: assets.merge(from_asset(event_id, "x", 1), info_nft(1)),
    },
  )
}

test fail_extra_name() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      mint: assets.add(both(), event_id, "x", 1),
    },
  )
}

test fail_burn() fail {
  run(Transaction { ..create_tx(free_event()), mint: nft(-1) })
}

test fail_nft_kept_in_wallet() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        info_output(),
        Output {
          ..record_output(free_event()),
          address: from_verification_key(stranger_key),
        },
      ],
    },
  )
}

test fail_record_without_nft() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        info_output(),
        Output { ..record_output(free_event()), value: from_lovelace(3 * ada) },
      ],
    },
  )
}

test fail_record_with_other_tokens() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        info_output(),
        Output {
          ..record_output(free_event()),
          value: assets.merge(from_lovelace(3 * ada), nft(1))
            |> assets.add(other_event_id, "junk", 1),
        },
      ],
    },
  )
}

test fail_record_with_script() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        info_output(),
        Output {
          ..record_output(free_event()),
          reference_script: Some(event_hash),
        },
      ],
    },
  )
}

test fail_no_datum() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        info_output(),
        Output { ..record_output(free_event()), datum: NoDatum },
      ],
    },
  )
}

test fail_already_cancelled() fail {
  create(EventDatum { ..free_event(), status: Cancelled })
}

test fail_other_seed() fail {
  create(EventDatum { ..free_event(), seed: ref(1) })
}

test fail_no_name() fail {
  create(EventDatum { ..free_event(), name: "" })
}

test fail_long_name() fail {
  create(EventDatum { ..free_event(), name: bytearray.concat(long_name, "x") })
}

test fail_short_organizer() fail {
  create(EventDatum { ..free_event(), organizer: #"01" })
}

test fail_short_beneficiary() fail {
  create(EventDatum { ..free_event(), beneficiary: address.Script(#"01") })
}

test fail_short_scanner_key() fail {
  create(EventDatum { ..free_event(), scanner_key: #"01" })
}

test fail_small_deposit() fail {
  create(EventDatum { ..free_event(), deposit: 2 * ada - 1 })
}

test fail_small_ticket_price() fail {
  create(EventDatum { ..paid_event(), ticket_price: 2 * ada - 1 })
}

test fail_negative_ticket_price() fail {
  create(EventDatum { ..paid_event(), ticket_price: -1 })
}

test fail_ends_before_start() fail {
  create(EventDatum { ..free_event(), event_end: free_event().event_start })
}

test fail_deadline_before_start() fail {
  create(
    EventDatum { ..free_event(), claim_deadline: free_event().event_start },
  )
}

test fail_forfeit_fee_above_all() fail {
  create(EventDatum { ..free_event(), forfeit_fee_bps: 10_001 })
}

test fail_negative_revenue_fee() fail {
  create(EventDatum { ..free_event(), revenue_fee_bps: -1 })
}

test fail_negative_settle_delay() fail {
  create(EventDatum { ..free_event(), settle_delay: -1 })
}

test fail_no_vesting() fail {
  create(EventDatum { ..free_event(), vesting_duration: 0 })
}

test fail_paid_with_deposit() fail {
  create(EventDatum { ..paid_event(), deposit: 2 * ada })
}

test fail_no_capacity() fail {
  create(EventDatum { ..free_event(), capacity: 0 })
}

test fail_capacity_above_most() fail {
  create(EventDatum { ..free_event(), capacity: 61 })
}

test fail_already_confirmed() fail {
  create(EventDatum { ..free_event(), status: Confirmed })
}

test fail_starts_with_guests() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [info_output(), record_output_as_is(free_event())],
    },
  )
}

test fail_starts_with_reports() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        info_output(),
        record_output_as_is(
          EventDatum { ..fresh(free_event()), reports: [attendee_key] },
        ),
      ],
    },
  )
}

test fail_without_info() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [record_output(free_event())],
    },
  )
}

test fail_info_not_minted() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      mint: nft(1),
      outputs: [record_output(free_event())],
    },
  )
}

test fail_two_infos() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      mint: assets.merge(nft(1), info_nft(2)),
    },
  )
}

test fail_info_for_stranger() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        record_output(free_event()),
        Output {
          ..info_output(),
          datum: inline(InfoDatum { organizer: stranger_key }),
        },
      ],
    },
  )
}

test fail_info_kept_in_wallet() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        record_output(free_event()),
        Output { ..info_output(), address: from_verification_key(stranger_key) },
      ],
    },
  )
}

test fail_info_with_record_nft() fail {
  run(
    Transaction {
      ..create_tx(free_event()),
      outputs: [
        record_output(free_event()),
        Output {
          ..info_output(),
          value: assets.merge(info_output().value, nft(1)),
        },
      ],
    },
  )
}
