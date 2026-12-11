//// Reading time from a transaction's validity range, the only clock a validator
//// has. A missing bound fails: it would let a transaction claim any time.

use aiken/interval.{Finite, between, entirely_between}
use cardano/transaction.{ValidityRange}
use seatlock/types.{Time}

/// The earliest moment the transaction can be accepted.
pub fn first_instant(range: ValidityRange) -> Time {
  expect Finite(time) = range.lower_bound.bound_type
  if range.lower_bound.is_inclusive {
    time
  } else {
    time + 1
  }
}

/// The latest moment the transaction can be accepted.
pub fn last_instant(range: ValidityRange) -> Time {
  expect Finite(time) = range.upper_bound.bound_type
  if range.upper_bound.is_inclusive {
    time
  } else {
    time - 1
  }
}

test inclusive_bounds() {
  let range = between(10, 20)
  first_instant(range) == 10 && last_instant(range) == 20
}

test exclusive_bounds() {
  let range = entirely_between(10, 20)
  first_instant(range) == 11 && last_instant(range) == 19
}
