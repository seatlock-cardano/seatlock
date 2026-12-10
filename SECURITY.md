# Security policy

SeatLock is in development for preprod. It has not been audited, and neither
has the contracts-library release it depends on. **Do not use it with real
funds.**

## Reporting a vulnerability

[Report it privately on GitHub](https://github.com/seatlock-cardano/seatlock/security/advisories/new).
Please do not open a public issue.

Include the affected validator or transaction, the steps to reproduce it, and
what an attacker could gain. Only the latest commit on `master` is supported.

## In scope

- Locked funds being stolen, frozen or sent to the wrong party
- Badges minted without a valid check-in
- Anything that breaks an invariant in [the protocol spec](spec/seatlock.md)
- Leaked keys or credentials

Gaps listed under "Known limitations" in the spec are already known.
