<p align="center">
  <img src="brand/images/banner.png" alt="SeatLock: Lock a deposit. Show up. Get it back. Event deposits and ticket escrow on Cardano." width="100%">
</p>

<p align="center">
  <a href="https://github.com/seatlock-cardano/seatlock/actions/workflows/ci.yml"><img src="https://github.com/seatlock-cardano/seatlock/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI status"></a>
  <a href="https://github.com/seatlock-cardano/seatlock/releases/latest"><img src="https://img.shields.io/github/v/release/seatlock-cardano/seatlock?color=0033AD" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-0033AD" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/network-preprod-0033AD" alt="Network: preprod">
</p>

<p align="center">
  <a href="https://seatlock.site"><b>Try it at seatlock.site</b></a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="spec/seatlock.md">Specification</a> ·
  <a href="docs/pitch.pdf">Pitch</a> ·
  <a href="https://youtu.be/OtYemRcDA9k">Video</a> ·
  <a href="https://github.com/seatlock-cardano/seatlock/releases">Releases</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

Free events lose a large share of registrants to no-shows. Paid events send
ticket money straight to the organizer, with no on-chain protection for buyers.

SeatLock turns each registration into a **seat**: ADA locked in a Cardano script
and released according to what happens at the event.

> [!WARNING]
> SeatLock is in development and has not been audited. It runs on
> the preprod test network. Do not use it with real funds.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/images/seat-lifecycle-dark.png">
  <img src="brand/images/seat-lifecycle-light.png" alt="An attendee registers by locking ADA in a seat held by the vault script. If they check in, they get their deposit back plus a badge NFT. If they do not show up, they forfeit the ADA. If the event is cancelled, they get a full refund." width="100%">
</picture>

| What happens | Free event | Paid event |
|---|---|---|
| **Attendee checks in** | Deposit returned, plus a badge NFT | Deposit returned, plus a badge NFT; ticket price becomes revenue |
| **Attendee does not show up** | Once the event is confirmed, deposit goes to the organizer, minus a 10% platform fee | Once the event is confirmed, deposit and ticket price become revenue |
| **Guest gives up their seat a day ahead** | Full refund | Full refund |
| **Event is cancelled, rejected or never confirmed** | Full refund | Full refund, and revenue goes back to guests |

**No proof, no money.** The organizer is paid nothing until the event is
confirmed: 24 hours after check-in closes, with at least 60% of guests checked
in and no guest reporting a problem, or by an admin decision within 7 days.

Revenue from a paid event is settled after a waiting period, 24 hours by default:
2% goes to the platform, and the rest vests to the organizer, over 7 days by
default. The protocol has an emergency pause, which never blocks check-ins or refunds.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/images/architecture-dark.png">
  <img src="brand/images/architecture-light.png" alt="The event_nft policy creates each event record, held by the event script. The vault reads the event record and the contracts-library Settings pause. It sends deposits, refunds and badges to attendees, forfeited deposits to the organizer, fees to the platform, and event revenue to contracts-library linear vesting." width="100%">
</picture>

The emergency pause and vesting come from IOG's
[contracts-library](https://github.com/input-output-hk/contracts-library). Read
the [protocol specification](spec/seatlock.md) for the validators, transactions,
invariants and known limitations.

## Quick start

You need [just](https://just.systems), [Aiken](https://aiken-lang.org) v1.1.24
and [Node.js](https://nodejs.org) 22 or later.
[Yaci DevKit](https://devkit.yaci.xyz) is optional; without it, the devnet tests
are skipped.

```bash
git clone https://github.com/seatlock-cardano/seatlock.git
cd seatlock
just build
just test
```

To test against a local chain, run `just test-integration`. It runs whole events
on a throwaway devnet, so it takes several minutes.

To submit transactions, copy `off-chain/.env.example` to `off-chain/.env.local`
and fill in a throwaway wallet. A Blockfrost, Koios or Demeter key is optional.
Then:

```bash
cd off-chain
just deploy     # set up the protocol
just run help   # list the commands: create, register, approve, claim, ...
```

### Web app

It runs at **[seatlock.site](https://seatlock.site)**, on preprod. To run your own copy:

```bash
just frontend   # then open http://localhost:5173
```

The app reads the chain through Koios without a key. To use your own Blockfrost
or Koios key, copy [`frontend/.env.example`](frontend/.env.example) to
`frontend/.env.local`. You need a Cardano wallet extension such as
[Lace](https://www.lace.io) or [Eternl](https://eternl.io), set to preprod.

To try it on a local chain instead, with a built-in test wallet:

```bash
just -f devnet/Justfile dev        # in another terminal; leave it running
just -f off-chain/Justfile deploy  # needs a MNEMONIC in off-chain/.env.local
just frontend
```

The network is set by `CARDANO_NETWORK` in [`.env`](.env), currently `preprod`.

## What's next

The [pitch](docs/pitch.pdf) explains the problem, the business model and how
SeatLock can grow with Cardano. A [4-minute video](https://youtu.be/OtYemRcDA9k)
shows how it works and answers common questions. The [roadmap](docs/roadmap.md) compares SeatLock
with other event apps and lists what we would build next, such as invite-only
events and reminders.

## Repository

| Directory | Contents |
|---|---|
| [`on-chain/`](on-chain) | Validators, in Aiken |
| [`off-chain/`](off-chain) | Transaction building, in TypeScript with MeshJS |
| [`frontend/`](frontend) | Web app, in TypeScript with React |
| [`devnet/`](devnet) | Local test chain, on Yaci DevKit |
| [`blueprint/`](blueprint) | Compiled validators, generated by the build |
| [`spec/`](spec) | Protocol specification |
| [`docs/`](docs) | Pitch and roadmap |
| [`deploy/`](deploy) | Putting the web app online, and going back to an earlier release |
| [`brand/`](brand) | Logos and images |

## Preprod deployment

| Script | Hash or address |
|---|---|
| Event script | [`addr_test1wp9cn3lyg8er8xfvexcvxstd9v3p6jw9hceypus6csweaagzxpskg`](https://preprod.cardanoscan.io/address/addr_test1wp9cn3lyg8er8xfvexcvxstd9v3p6jw9hceypus6csweaagzxpskg) |
| Vault script | [`addr_test1wra2er3llztlt8hl3ud2ehwk30m67dznxsw2qk6lw0z45es52jd8p`](https://preprod.cardanoscan.io/address/addr_test1wra2er3llztlt8hl3ud2ehwk30m67dznxsw2qk6lw0z45es52jd8p) |
| Badge policy | `faac8e3ff897f59eff8f1aacddd68bf7af3453341ca05b5f73c55a66` |

Each event has its own `event_nft` policy. The Settings UTxO was created in
[`2acb96d7…10ee`](https://preprod.cardanoscan.io/transaction/2acb96d7193ada07fd40cfe972a65892753dc642179c199c52d43b5ffe1410ee).

## Team

| [<img src="https://github.com/Mechack08.png?size=160" width="80" alt=""><br>@Mechack08](https://github.com/Mechack08) | [<img src="https://github.com/mwatsimulamo.png?size=160" width="80" alt=""><br>**Olivier Mwatsimulamo**<br>@mwatsimulamo](https://github.com/mwatsimulamo) | [<img src="https://github.com/MartinMus.png?size=160" width="80" alt=""><br>**Martin Musagara**<br>@MartinMus](https://github.com/MartinMus) |
|:---:|:---:|:---:|

## Releases

Each release on the [Releases page](https://github.com/seatlock-cardano/seatlock/releases)
holds the web app, the compiled validators and the off-chain package, with
checksums and build provenance. What changed is in [CHANGELOG.md](CHANGELOG.md);
how to make a release, deploy it, and go back to an earlier one is in
[RELEASING.md](RELEASING.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability, follow the
[security policy](SECURITY.md).

## Acknowledgements

Built for the Cardano DevX Hackathon, December 2026. SeatLock was scaffolded with
[cardano-init](https://github.com/input-output-hk/cardano-init) and uses the
[contracts-library](https://github.com/input-output-hk/contracts-library) for its
emergency pause and linear vesting. Everything else in this repository was
written during the hackathon.

## License

[Apache-2.0](LICENSE)
