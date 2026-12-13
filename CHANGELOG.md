# Changelog

What changes in each release of SeatLock. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Until 1.0.0, a minor
version may change the validators, and so the script addresses. How to cut a
release is in [RELEASING.md](RELEASING.md).

## [Unreleased]

## [0.1.0] - 2026-12-13

The version submitted to the Cardano DevX Hackathon, live on preprod at
[seatlock.site](https://seatlock.site).

### Added

- **Validators**, in Aiken: `event_nft` mints each event's record, `event`
  keeps its guest list and status, and `vault` holds every seat and pays out only
  as the record allows ([#11](https://github.com/seatlock-cardano/seatlock/pull/11)).
- **Transactions**, in TypeScript with MeshJS, as a library and a command line
  ([#12](https://github.com/seatlock-cardano/seatlock/pull/12)).
- **Web app**: create, find and reserve events; tickets; check-in at the door
  from any phone; payouts ([#13](https://github.com/seatlock-cardano/seatlock/pull/13),
  [#14](https://github.com/seatlock-cardano/seatlock/pull/14)).
- Search events by place or distance, and checks on every form field
  ([#15](https://github.com/seatlock-cardano/seatlock/pull/15)).
- **No proof, no money**: hosts are paid only once an event is confirmed, after a
  24-hour report window with 60% of guests checked in, or by an admin decision;
  otherwise everyone is refunded. Door screen with a changing code
  ([#17](https://github.com/seatlock-cardano/seatlock/pull/17)).
- Guests can give up their seat a day ahead for a full refund, saying why
  ([#18](https://github.com/seatlock-cardano/seatlock/pull/18)).
- The web app online at seatlock.site, with a deploy script
  ([#19](https://github.com/seatlock-cardano/seatlock/pull/19)).
- Pitch, roadmap and hackathon submission
  ([#20](https://github.com/seatlock-cardano/seatlock/pull/20),
  [#21](https://github.com/seatlock-cardano/seatlock/pull/21),
  [#25](https://github.com/seatlock-cardano/seatlock/pull/25)).
- Releases: each tag publishes the web app, the blueprint and the off-chain
  package with checksums and build provenance. Deploys keep earlier builds on
  the server, so going back is one command, and a deploy that does not answer
  goes back by itself. The site shows its version and serves `/version.json`.

### Changed

- Amounts read tADA on test networks and ADA on mainnet
  ([#22](https://github.com/seatlock-cardano/seatlock/pull/22)).

### Fixed

- Forms and tickets stay steady when the network falters
  ([#16](https://github.com/seatlock-cardano/seatlock/pull/16)).

### Security

- Cleared every Dependabot alert in the off-chain dependencies: vitest 5 and
  vite 8 for tests, undici 6 in the Mesh provider
  ([#23](https://github.com/seatlock-cardano/seatlock/pull/23)).

[Unreleased]: https://github.com/seatlock-cardano/seatlock/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/seatlock-cardano/seatlock/releases/tag/v0.1.0
