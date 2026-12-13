# Contributing to SeatLock

## Set up

Follow the [quick start](README.md#quick-start), then run `just test` to check
that everything works before you change anything.

## Make a change

1. Branch from `master`: `feat/…`, `fix/…`, `docs/…` or `chore/…`.
2. If you change a validator or transaction, update [`spec/`](spec/) in the
   same pull request.
3. Run `aiken fmt` in `on-chain/`, then `just build` and `just test`.
4. Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) if people
   using SeatLock would notice the change.
5. Open a pull request. CI must pass before it is merged.

Releases are made by maintainers: see [RELEASING.md](RELEASING.md).

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org):
`feat:`, `fix:`, `docs:`, `test:`, `chore:`.

## Project rules

- Components share data only through `blueprint/plutus.json` and `.env`. They
  never import each other's source.
- `blueprint/plutus.json` is generated. Do not edit or commit it.
- Keep `contracts-library-aiken` and `@contracts-library/meshjs` pinned, and
  bump them together.
- Never commit a mnemonic or API key. Put them in `off-chain/.env.local`, and
  use a throwaway wallet.

[AGENTS.md](AGENTS.md) has the full rules, for people and AI agents alike.

Report vulnerabilities through the [security policy](SECURITY.md), not a public
issue. Contributions are licensed under [Apache-2.0](LICENSE).
