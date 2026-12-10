use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/interval
use cardano/address.{Address, Script, from_script, from_verification_key}
use cardano/assets.{AssetName, PolicyId, from_asset, from_lovelace}
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Spend, Transaction, resolve_input,
}
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting
use helpers.{
  mock_settings_input, test_settings_policy, test_settings_token_name,
}
use protocol_settings
use seatlock/event_record
use seatlock/fixtures.{
  ada, approval_with_badge, approval_without_badge, attendee, attendee_key,
  beneficiary_key, deadline, during_check_in, end, event_id, event_input,
  free_event, inline, organizer_key, other_event_id, paid_event, pay,
  platform_key, ref, revenue_input, revenue_output, seat_input, seat_ref,
  settle_delay, start, stranger_key, tx_at, vault_hash, vesting_duration,
  vesting_hash, with_status,
}
use seatlock/types.{
  Cancelled, Claim, EventDatum, Refund, RevenueDatum, SeatDatum, Settle, Sweep,
  VaultDatum, VaultRedeemer,
}
use seatlock/vault_rules.{
  Seat, approval_message, badge_name, can_claim, can_refund, can_settle,
  can_sweep, recovery_delay,
}

/// Holds seats and revenue, and mints badges. Vault and badge policy are one
/// script because each must recognize the other.
validator vault(
  fee_address: Address,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  vesting_script: ScriptHash,
) {
  spend(
    datum: Option<VaultDatum>,
    redeemer: VaultRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(vault_datum) = datum
    let own = resolve_input(tx.inputs, own_ref)
    expect Script(own_hash) = own.address.payment_credential
    let is_live = fn() {
      let settings = protocol_settings.read(
        tx,
        settings_policy,
        settings_token_name,
      )
      !settings.pause_protocol
    }
    when vault_datum is {
      SeatDatum { event_id, attendee } -> {
        let event = event_record.read(tx.reference_inputs, event_id)
        let seat = Seat { reference: own_ref, output: own, event_id, attendee }
        when redeemer is {
          Claim { signature, mint_badge } ->
            can_claim(seat, event, own_hash, signature, mint_badge, tx)
          Sweep ->
            is_live() && can_sweep(seat, event, own_hash, fee_address, tx)
          Refund -> can_refund(seat, event, tx)
          Settle -> False
        }
      }
      RevenueDatum { event_id, .. } -> {
        expect redeemer == Settle
        let event = event_record.read(tx.reference_inputs, event_id)
        is_live() && can_settle(
          event_id,
          event,
          own_hash,
          fee_address,
          vesting_script,
          tx,
        )
      }
    }
  }

  mint(_redeemer: Data, policy_id: PolicyId, tx: Transaction) {
    let tokens = dict.to_pairs(assets.tokens(tx.mint, policy_id))
    let is_burn = list.all(tokens, fn(Pair(_, quantity)) { quantity < 0 })
    is_burn || and {
      when tokens is {
        [Pair(_, 1)] -> True
        _ -> False
      },
      list.any(
        tx.redeemers,
        fn(Pair(purpose, redeemer)) {
          when purpose is {
            Spend(reference) -> {
              let input = resolve_input(tx.inputs, reference)
              if input.address.payment_credential == Script(policy_id) {
                expect action: VaultRedeemer = redeemer
                when action is {
                  Claim { mint_badge, .. } -> mint_badge
                  _ -> False
                }
              } else {
                False
              }
            }
            _ -> False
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

fn platform() -> Address {
  from_verification_key(platform_key)
}

fn organizer() -> Address {
  from_verification_key(organizer_key)
}

fn run(
  datum: VaultDatum,
  redeemer: VaultRedeemer,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  vault.spend(
    platform(),
    test_settings_policy,
    test_settings_token_name,
    vesting_hash,
    Some(datum),
    redeemer,
    own_ref,
    tx,
  )
}

fn run_mint(tx: Transaction) -> Bool {
  vault.mint(
    platform(),
    test_settings_policy,
    test_settings_token_name,
    vesting_hash,
    Void,
    vault_hash,
    tx,
  )
}

fn seat_datum() -> VaultDatum {
  SeatDatum { event_id, attendee: attendee() }
}

fn run_seat(redeemer: VaultRedeemer, tx: Transaction) -> Bool {
  run(seat_datum(), redeemer, seat_ref, tx)
}

/// The same seat's output reference, as an output's tag.
fn tag(reference: OutputReference) -> transaction.Datum {
  inline(reference)
}

fn price(event: EventDatum) -> Int {
  event.deposit + event.ticket_price
}

fn live(event: EventDatum) -> List<Input> {
  [event_input(event), mock_settings_input(False)]
}

fn paused(event: EventDatum) -> List<Input> {
  [event_input(event), mock_settings_input(True)]
}

/// Replace the first output.
fn first(tx: Transaction, output: Output) -> Transaction {
  expect [_, ..rest] = tx.outputs
  Transaction { ..tx, outputs: [output, ..rest] }
}

/// Replace the second output.
fn second(tx: Transaction, output: Output) -> Transaction {
  expect [head, _, ..rest] = tx.outputs
  Transaction { ..tx, outputs: [head, output, ..rest] }
}

fn at_time(tx: Transaction, range: transaction.ValidityRange) -> Transaction {
  Transaction { ..tx, validity_range: range }
}

/// The seat holds `value` instead.
fn holding(tx: Transaction, value: assets.Assets) -> Transaction {
  Transaction { ..tx, inputs: [seat_input(seat_ref, value)] }
}

fn with_references(tx: Transaction, inputs: List<Input>) -> Transaction {
  Transaction { ..tx, reference_inputs: inputs }
}

// ---------------------------------------------------------------------- Claim

fn badge() -> AssetName {
  badge_name(event_id, attendee_key)
}

fn claim_output(event: EventDatum) -> Output {
  pay(
    attendee(),
    from_lovelace(event.deposit) |> assets.add(vault_hash, badge(), 1),
    tag(seat_ref),
  )
}

/// Check in with a badge. The pause is not read.
fn claim_tx(event: EventDatum) -> Transaction {
  Transaction {
    ..tx_at(during_check_in()),
    inputs: [seat_input(seat_ref, from_lovelace(price(event)))],
    reference_inputs: [event_input(event)],
    mint: from_asset(vault_hash, badge(), 1),
    outputs: if event.ticket_price == 0 {
      [claim_output(event)]
    } else {
      [claim_output(event), revenue_output(event.ticket_price, seat_ref)]
    },
  }
}

const claim_redeemer =
  Claim { signature: approval_with_badge, mint_badge: True }

fn claim(tx: Transaction) -> Bool {
  run_seat(claim_redeemer, tx)
}

fn claim_free() -> Transaction {
  claim_tx(free_event())
}

fn claim_paid() -> Transaction {
  claim_tx(paid_event())
}

/// Check in an extra seat, without a badge.
fn claim_guest_tx() -> Transaction {
  Transaction {
    ..claim_free(),
    mint: assets.zero,
    outputs: [pay(attendee(), from_lovelace(10 * ada), tag(seat_ref))],
  }
}

const claim_guest_redeemer =
  Claim { signature: approval_without_badge, mint_badge: False }

test approval_message_matches_spec() {
  approval_message(event_id, attendee_key, seat_ref, True) == #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc010301"
}

test claim_free_event() {
  claim(claim_free())
}

test claim_paid_event() {
  claim(claim_paid())
}

test claim_without_badge() {
  run_seat(claim_guest_redeemer, claim_guest_tx())
}

test claim_while_paused() {
  claim(with_references(claim_free(), paused(free_event())))
}

test fail_claim_before_start() fail {
  claim(at_time(claim_free(), interval.between(start - 1, deadline)))
}

test fail_claim_after_deadline() fail {
  claim(at_time(claim_free(), interval.between(start, deadline + 1)))
}

test fail_claim_without_start_time() fail {
  claim(at_time(claim_free(), interval.before(deadline)))
}

test fail_claim_without_end_time() fail {
  claim(at_time(claim_free(), interval.after(start)))
}

test fail_claim_cancelled_event() fail {
  claim(
    with_references(
      claim_free(),
      [event_input(with_status(free_event(), Cancelled))],
    ),
  )
}

test fail_claim_without_event() fail {
  claim(with_references(claim_free(), []))
}

test fail_claim_fake_event_record() fail {
  let record = event_input(free_event())
  claim(
    with_references(
      claim_free(),
      [
        Input {
          ..record,
          output: Output {
            ..record.output,
            value: from_lovelace(3 * ada)
              |> assets.add(other_event_id, event_record.token_name, 1),
          },
        },
      ],
    ),
  )
}

test fail_claim_forged_signature() fail {
  run_seat(
    Claim { signature: approval_without_badge, mint_badge: True },
    claim_free(),
  )
}

test fail_claim_by_old_scanner() fail {
  claim(
    with_references(
      claim_free(),
      [
        event_input(
          EventDatum {
            ..free_event(),
            scanner_key: #"0909090909090909090909090909090909090909090909090909090909090909",
          },
        ),
      ],
    ),
  )
}

test fail_claim_adds_unapproved_badge() fail {
  run_seat(
    Claim { signature: approval_without_badge, mint_badge: False },
    Transaction { ..claim_guest_tx(), mint: claim_free().mint },
  )
}

test fail_claim_reuses_approval_for_other_seat() fail {
  let tx = Transaction {
    ..claim_free(),
    inputs: [seat_input(ref(5), from_lovelace(10 * ada))],
    outputs: [Output { ..claim_output(free_event()), datum: tag(ref(5)) }],
  }
  run(seat_datum(), claim_redeemer, ref(5), tx)
}

test fail_claim_short_deposit() fail {
  claim(
    first(
      claim_free(),
      Output {
        ..claim_output(free_event()),
        value: claim_output(free_event()).value |> assets.add("", "", -1),
      },
    ),
  )
}

test fail_claim_to_stranger() fail {
  claim(
    first(
      claim_free(),
      Output {
        ..claim_output(free_event()),
        address: from_verification_key(stranger_key),
      },
    ),
  )
}

test fail_claim_changes_stake_credential() fail {
  claim(
    first(
      claim_free(),
      Output {
        ..claim_output(free_event()),
        address: from_verification_key(attendee_key)
          |> address.with_delegation_key(stranger_key),
      },
    ),
  )
}

test fail_claim_untagged() fail {
  claim(
    first(claim_free(), Output { ..claim_output(free_event()), datum: NoDatum }),
  )
}

test fail_claim_tagged_with_other_seat() fail {
  claim(
    first(
      claim_free(),
      Output { ..claim_output(free_event()), datum: tag(ref(5)) },
    ),
  )
}

test fail_claim_keeps_badge() fail {
  claim(
    first(
      claim_free(),
      Output { ..claim_output(free_event()), value: from_lovelace(10 * ada) },
    ),
  )
}

test fail_claim_mints_no_badge() fail {
  claim(Transaction { ..claim_free(), mint: assets.zero })
}

test fail_claim_mints_two_badges() fail {
  claim(
    Transaction { ..claim_free(), mint: from_asset(vault_hash, badge(), 2) },
  )
}

test fail_claim_mints_badge_for_other() fail {
  let name = badge_name(event_id, stranger_key)
  claim(
    Transaction {
      ..claim_free(),
      mint: from_asset(vault_hash, name, 1),
      outputs: [
        Output {
          ..claim_output(free_event()),
          value: from_asset(vault_hash, name, 1)
            |> assets.add("", "", 10 * ada),
        },
      ],
    },
  )
}

test fail_claim_mints_extra_badge() fail {
  claim(
    Transaction {
      ..claim_free(),
      mint: claim_free().mint |> assets.add(vault_hash, "x", 1),
    },
  )
}

test fail_claim_underpaid_seat() fail {
  claim(holding(claim_free(), from_lovelace(10 * ada - 1)))
}

test fail_claim_overpaid_seat() fail {
  claim(holding(claim_free(), from_lovelace(10 * ada + 1)))
}

test fail_claim_seat_with_token() fail {
  claim(
    holding(
      claim_free(),
      from_lovelace(10 * ada) |> assets.add(other_event_id, "junk", 1),
    ),
  )
}

test fail_claim_seat_with_script() fail {
  let seat = seat_input(seat_ref, from_lovelace(10 * ada))
  claim(
    Transaction {
      ..claim_free(),
      inputs: [
        Input {
          ..seat,
          output: Output { ..seat.output, reference_script: Some(vault_hash) },
        },
      ],
    },
  )
}

test fail_claim_takes_ticket_price() fail {
  claim(Transaction { ..claim_paid(), outputs: [claim_output(paid_event())] })
}

test fail_claim_short_revenue() fail {
  claim(second(claim_paid(), revenue_output(40 * ada - 1, seat_ref)))
}

test fail_claim_untagged_revenue() fail {
  claim(second(claim_paid(), revenue_output(40 * ada, ref(5))))
}

test fail_claim_revenue_to_other_event() fail {
  claim(
    second(
      claim_paid(),
      Output {
        ..revenue_output(40 * ada, seat_ref),
        datum: inline(RevenueDatum { event_id: other_event_id, seat: seat_ref }),
      },
    ),
  )
}

test fail_claim_revenue_to_stranger() fail {
  claim(
    second(
      claim_paid(),
      Output {
        ..revenue_output(40 * ada, seat_ref),
        address: from_verification_key(stranger_key),
      },
    ),
  )
}

test fail_claim_revenue_with_stake_credential() fail {
  claim(
    second(
      claim_paid(),
      Output {
        ..revenue_output(40 * ada, seat_ref),
        address: from_script(vault_hash)
          |> address.with_delegation_key(stranger_key),
      },
    ),
  )
}

test fail_claim_revenue_with_token() fail {
  claim(
    second(
      claim_paid(),
      Output {
        ..revenue_output(40 * ada, seat_ref),
        value: from_lovelace(40 * ada) |> assets.add(other_event_id, "junk", 1),
      },
    ),
  )
}

test fail_claim_revenue_with_script() fail {
  claim(
    second(
      claim_paid(),
      Output {
        ..revenue_output(40 * ada, seat_ref),
        reference_script: Some(vault_hash),
      },
    ),
  )
}

// ---------------------------------------------------------------------- Sweep

/// A no-show's seat. For a free event with a 10 ADA deposit and a 10% fee.
fn sweep_tx(event: EventDatum) -> Transaction {
  Transaction {
    ..tx_at(interval.after(deadline + 1)),
    inputs: [seat_input(seat_ref, from_lovelace(price(event)))],
    reference_inputs: live(event),
    extra_signatories: [organizer_key],
    outputs: if event.ticket_price == 0 {
      [
        pay(platform(), from_lovelace(1 * ada), tag(seat_ref)),
        pay(organizer(), from_lovelace(9 * ada), tag(seat_ref)),
      ]
    } else {
      [revenue_output(price(event), seat_ref)]
    },
  }
}

fn sweep(tx: Transaction) -> Bool {
  run_seat(Sweep, tx)
}

fn sweep_free() -> Transaction {
  sweep_tx(free_event())
}

fn sweep_paid() -> Transaction {
  sweep_tx(paid_event())
}

test sweep_free_event() {
  sweep(sweep_free())
}

test sweep_paid_event() {
  sweep(sweep_paid())
}

test sweep_without_fee() {
  let event = EventDatum { ..free_event(), forfeit_fee_bps: 0 }
  sweep(
    Transaction {
      ..sweep_tx(event),
      outputs: [pay(organizer(), from_lovelace(10 * ada), tag(seat_ref))],
    },
  )
}

test fail_sweep_at_deadline() fail {
  sweep(at_time(sweep_free(), interval.after(deadline)))
}

test fail_sweep_without_start_time() fail {
  sweep(at_time(sweep_free(), interval.everything))
}

test fail_sweep_unsigned() fail {
  sweep(Transaction { ..sweep_free(), extra_signatories: [stranger_key] })
}

test fail_sweep_while_paused() fail {
  sweep(with_references(sweep_free(), paused(free_event())))
}

test fail_sweep_without_settings() fail {
  sweep(with_references(sweep_free(), [event_input(free_event())]))
}

test fail_sweep_cancelled_event() fail {
  sweep(
    with_references(sweep_free(), live(with_status(free_event(), Cancelled))),
  )
}

test fail_sweep_short_fee() fail {
  sweep(
    first(
      sweep_free(),
      pay(platform(), from_lovelace(1 * ada - 1), tag(seat_ref)),
    ),
  )
}

test fail_sweep_fee_to_stranger() fail {
  sweep(
    first(
      sweep_free(),
      pay(
        from_verification_key(stranger_key),
        from_lovelace(1 * ada),
        tag(seat_ref),
      ),
    ),
  )
}

test fail_sweep_untagged_fee() fail {
  sweep(first(sweep_free(), pay(platform(), from_lovelace(1 * ada), NoDatum)))
}

test fail_sweep_short_organizer() fail {
  sweep(
    second(
      sweep_free(),
      pay(organizer(), from_lovelace(9 * ada - 1), tag(seat_ref)),
    ),
  )
}

test fail_sweep_untagged_organizer() fail {
  sweep(second(sweep_free(), pay(organizer(), from_lovelace(9 * ada), NoDatum)))
}

test fail_sweep_malformed_seat() fail {
  sweep(holding(sweep_free(), from_lovelace(10 * ada + 1)))
}

test fail_sweep_paid_to_organizer() fail {
  sweep(
    first(
      sweep_paid(),
      pay(organizer(), from_lovelace(42 * ada), tag(seat_ref)),
    ),
  )
}

test fail_sweep_paid_short_revenue() fail {
  sweep(first(sweep_paid(), revenue_output(42 * ada - 1, seat_ref)))
}

fn sweep_two_seats() -> Transaction {
  Transaction {
    ..sweep_free(),
    inputs: [
      seat_input(seat_ref, from_lovelace(10 * ada)),
      seat_input(ref(5), from_lovelace(10 * ada)),
    ],
  }
}

fn run_two_sweeps(tx: Transaction) -> Bool {
  sweep(tx) && run(seat_datum(), Sweep, ref(5), tx)
}

test sweep_two_seats_paying_both() {
  let tx = sweep_two_seats()
  run_two_sweeps(
    Transaction {
      ..tx,
      outputs: list.concat(
        tx.outputs,
        [
          pay(platform(), from_lovelace(1 * ada), tag(ref(5))),
          pay(organizer(), from_lovelace(9 * ada), tag(ref(5))),
        ],
      ),
    },
  )
}

test fail_sweep_two_seats_paying_one() fail {
  run_two_sweeps(sweep_two_seats())
}

// --------------------------------------------------------------------- Refund

fn cancelled_event() -> EventDatum {
  with_status(paid_event(), Cancelled)
}

/// A stranger refunds an attendee. The pause is not read.
fn refund_tx() -> Transaction {
  Transaction {
    ..tx_at(interval.everything),
    inputs: [seat_input(seat_ref, from_lovelace(42 * ada))],
    reference_inputs: [event_input(cancelled_event())],
    extra_signatories: [stranger_key],
    outputs: [pay(attendee(), from_lovelace(42 * ada), tag(seat_ref))],
  }
}

fn refund(tx: Transaction) -> Bool {
  run_seat(Refund, tx)
}

test refund_by_stranger() {
  refund(refund_tx())
}

test refund_by_attendee() {
  refund(
    Transaction {
      ..refund_tx(),
      extra_signatories: [attendee_key],
      outputs: [],
    },
  )
}

test refund_while_paused() {
  refund(with_references(refund_tx(), paused(cancelled_event())))
}

test refund_malformed_seat() {
  let value = from_lovelace(50 * ada) |> assets.add(other_event_id, "gift", 3)
  refund(
    Transaction {
      ..refund_tx(),
      inputs: [seat_input(seat_ref, value)],
      reference_inputs: [event_input(paid_event())],
      outputs: [pay(attendee(), value, tag(seat_ref))],
    },
  )
}

test fail_refund_active_event() fail {
  refund(with_references(refund_tx(), [event_input(paid_event())]))
}

test fail_refund_active_event_by_attendee() fail {
  refund(
    Transaction {
      ..refund_tx(),
      reference_inputs: [event_input(paid_event())],
      extra_signatories: [attendee_key],
    },
  )
}

test fail_refund_without_event() fail {
  refund(with_references(refund_tx(), []))
}

test fail_refund_skimmed() fail {
  refund(
    first(
      refund_tx(),
      pay(attendee(), from_lovelace(42 * ada - 1), tag(seat_ref)),
    ),
  )
}

test fail_refund_keeps_tokens() fail {
  refund(
    holding(
      refund_tx(),
      from_lovelace(42 * ada) |> assets.add(other_event_id, "gift", 3),
    ),
  )
}

test fail_refund_to_stranger() fail {
  refund(
    first(
      refund_tx(),
      pay(
        from_verification_key(stranger_key),
        from_lovelace(42 * ada),
        tag(seat_ref),
      ),
    ),
  )
}

test fail_refund_changes_stake_credential() fail {
  refund(
    first(
      refund_tx(),
      pay(
        from_verification_key(attendee_key)
          |> address.with_delegation_key(stranger_key),
        from_lovelace(42 * ada),
        tag(seat_ref),
      ),
    ),
  )
}

test fail_refund_untagged() fail {
  refund(first(refund_tx(), pay(attendee(), from_lovelace(42 * ada), NoDatum)))
}

test fail_refund_two_seats_paying_one() fail {
  let tx = Transaction {
    ..refund_tx(),
    inputs: [
      seat_input(seat_ref, from_lovelace(42 * ada)),
      seat_input(ref(5), from_lovelace(42 * ada)),
    ],
  }
  refund(tx) && run(seat_datum(), Refund, ref(5), tx)
}

// --------------------------------------------------------------------- Settle

const settle_time = end + settle_delay

fn payout_datum() -> VestingDatum {
  VestingDatum {
    beneficiary: address.VerificationKey(beneficiary_key),
    locker: address.VerificationKey(organizer_key),
    vesting: [VestedAsset { policy: "", name: "", total: 98 * ada }],
    start_time: settle_time,
    end_time: settle_time + vesting_duration,
    recovery_time: settle_time + vesting_duration + recovery_delay,
  }
}

fn payout_output(datum: VestingDatum) -> Output {
  pay(from_script(vesting_hash), from_lovelace(98 * ada), inline(datum))
}

/// Settle 100 ADA of revenue from two seats, with a 2% fee.
fn settle_tx() -> Transaction {
  Transaction {
    ..tx_at(interval.after(settle_time)),
    inputs: [revenue_input(ref(2), 60 * ada), revenue_input(ref(3), 40 * ada)],
    reference_inputs: live(paid_event()),
    extra_signatories: [organizer_key],
    outputs: [
      pay(platform(), from_lovelace(2 * ada), NoDatum),
      payout_output(payout_datum()),
    ],
  }
}

fn settle(tx: Transaction) -> Bool {
  run(RevenueDatum { event_id, seat: ref(2) }, Settle, ref(2), tx) && run(
    RevenueDatum { event_id, seat: ref(3) },
    Settle,
    ref(3),
    tx,
  )
}

/// Run only the first input's check, for transactions that mix inputs.
fn settle_first(tx: Transaction) -> Bool {
  run(RevenueDatum { event_id, seat: ref(2) }, Settle, ref(2), tx)
}

fn settle_into(output: Output) -> Bool {
  settle(second(settle_tx(), output))
}

test settle_revenue() {
  settle(settle_tx())
}

test settle_without_fee() {
  let event = EventDatum { ..paid_event(), revenue_fee_bps: 0 }
  let datum = VestingDatum {
    ..payout_datum(),
    vesting: [VestedAsset { policy: "", name: "", total: 100 * ada }],
  }
  settle(
    Transaction {
      ..settle_tx(),
      reference_inputs: live(event),
      outputs: [
        Output { ..payout_output(datum), value: from_lovelace(100 * ada) },
      ],
    },
  )
}

test fail_settle_early() fail {
  let time = settle_time - 1
  settle(
    second(
      at_time(settle_tx(), interval.after(time)),
      payout_output(
        VestingDatum {
          ..payout_datum(),
          start_time: time,
          end_time: time + vesting_duration,
          recovery_time: time + vesting_duration + recovery_delay,
        },
      ),
    ),
  )
}

test fail_settle_without_start_time() fail {
  settle(at_time(settle_tx(), interval.everything))
}

test fail_settle_unsigned() fail {
  settle(Transaction { ..settle_tx(), extra_signatories: [stranger_key] })
}

test fail_settle_while_paused() fail {
  settle(with_references(settle_tx(), paused(paid_event())))
}

test fail_settle_short_fee() fail {
  settle(
    first(settle_tx(), pay(platform(), from_lovelace(2 * ada - 1), NoDatum)),
  )
}

test fail_settle_fee_to_stranger() fail {
  settle(
    first(
      settle_tx(),
      pay(from_verification_key(stranger_key), from_lovelace(2 * ada), NoDatum),
    ),
  )
}

test fail_settle_short_payout() fail {
  settle_into(
    Output {
      ..payout_output(payout_datum()),
      value: from_lovelace(98 * ada - 1),
    },
  )
}

test fail_settle_payout_to_organizer() fail {
  settle_into(Output { ..payout_output(payout_datum()), address: organizer() })
}

test fail_settle_changes_beneficiary() fail {
  settle_into(
    payout_output(
      VestingDatum {
        ..payout_datum(),
        beneficiary: address.VerificationKey(stranger_key),
      },
    ),
  )
}

test fail_settle_vests_faster() fail {
  settle_into(
    payout_output(
      VestingDatum { ..payout_datum(), end_time: payout_datum().start_time + 1 },
    ),
  )
}

test fail_settle_backdates_vesting() fail {
  settle_into(payout_output(VestingDatum { ..payout_datum(), start_time: 0 }))
}

test fail_settle_understates_payout() fail {
  settle_into(
    payout_output(
      VestingDatum {
        ..payout_datum(),
        vesting: [VestedAsset { policy: "", name: "", total: 1 }],
      },
    ),
  )
}

test fail_settle_recovers_early() fail {
  settle_into(
    payout_output(
      VestingDatum {
        ..payout_datum(),
        recovery_time: payout_datum().end_time + 1,
      },
    ),
  )
}

test fail_settle_with_seat() fail {
  let tx = settle_tx()
  settle_first(
    Transaction {
      ..tx,
      inputs: [seat_input(seat_ref, from_lovelace(42 * ada)), ..tx.inputs],
    },
  )
}

test fail_settle_two_events() fail {
  let tx = settle_tx()
  let other = revenue_input(ref(4), 100 * ada)
  settle_first(
    Transaction {
      ..tx,
      inputs: [
        Input {
          ..other,
          output: Output {
            ..other.output,
            datum: inline(
              RevenueDatum { event_id: other_event_id, seat: ref(4) },
            ),
            value: assets.zero,
          },
        },
        ..tx.inputs
      ],
    },
  )
}

test fail_settle_hides_revenue() fail {
  let tx = settle_tx()
  settle_first(
    Transaction { ..tx, inputs: [revenue_input(ref(4), 50 * ada), ..tx.inputs] },
  )
}

test fail_settle_a_seat() fail {
  run(
    seat_datum(),
    Settle,
    seat_ref,
    Transaction {
      ..settle_tx(),
      inputs: [seat_input(seat_ref, from_lovelace(100 * ada))],
    },
  )
}

test fail_sweep_revenue() fail {
  run(RevenueDatum { event_id, seat: ref(2) }, Sweep, ref(2), settle_tx())
}

test fail_refund_revenue() fail {
  run(RevenueDatum { event_id, seat: ref(2) }, Refund, ref(2), settle_tx())
}

test fail_claim_revenue() fail {
  run(
    RevenueDatum { event_id, seat: ref(2) },
    claim_redeemer,
    ref(2),
    settle_tx(),
  )
}

// --------------------------------------------------------------------- Badges

fn mint_tx(redeemer: VaultRedeemer) -> Transaction {
  let data: Data = redeemer
  Transaction { ..claim_free(), redeemers: [Pair(Spend(seat_ref), data)] }
}

fn mint_quantity(quantity: Int) -> Transaction {
  Transaction {
    ..mint_tx(claim_redeemer),
    mint: from_asset(vault_hash, badge(), quantity),
  }
}

test mint_badge() {
  run_mint(mint_tx(claim_redeemer))
}

test burn_badge() {
  run_mint(
    Transaction {
      ..tx_at(interval.everything),
      mint: from_asset(vault_hash, badge(), -1),
    },
  )
}

test fail_mint_without_seat() fail {
  run_mint(Transaction { ..mint_tx(claim_redeemer), inputs: [], redeemers: [] })
}

test fail_mint_with_other_scripts_input() fail {
  let tx = mint_tx(claim_redeemer)
  run_mint(Transaction { ..tx, inputs: [revenue_at_event_script()] })
}

fn revenue_at_event_script() -> Input {
  Input { ..event_input(free_event()), output_reference: seat_ref }
}

test fail_mint_without_approval() fail {
  run_mint(mint_tx(claim_guest_redeemer))
}

test fail_mint_on_refund() fail {
  run_mint(mint_tx(Refund))
}

test fail_mint_on_sweep() fail {
  run_mint(mint_tx(Sweep))
}

test fail_mint_two() fail {
  run_mint(mint_quantity(2))
}

test fail_mint_two_names() fail {
  let tx = mint_tx(claim_redeemer)
  run_mint(Transaction { ..tx, mint: assets.add(tx.mint, vault_hash, "x", 1) })
}

test fail_mint_and_burn() fail {
  let tx = mint_tx(claim_redeemer)
  run_mint(Transaction { ..tx, mint: assets.add(tx.mint, vault_hash, "x", -1) })
}
