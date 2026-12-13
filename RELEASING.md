# Releasing SeatLock

A release is a git tag, such as `v0.2.0`. Pushing it runs the
[release workflow](.github/workflows/release.yml), which builds everything from
scratch, runs every test and publishes a
[GitHub release](https://github.com/seatlock-cardano/seatlock/releases). The web
app online is then moved to that release with one command.

## What a release holds

| File | What it is |
|---|---|
| `seatlock-web-preprod-vX.Y.Z.tar.gz` | The web app for preprod, ready for nginx. This is what gets deployed. |
| `seatlock-blueprint-vX.Y.Z.json` | The compiled validators (CIP-57 blueprint). |
| `seatlock-off-chain-X.Y.Z.tgz` | The transaction library and command line, as an npm package. |
| `SHA256SUMS` | Checksums of the files above. |

Each file also has a signed [build provenance](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations)
record, which shows it was built by this repository's workflow from the tagged
commit. To check one:

```bash
gh attestation verify seatlock-web-preprod-v0.2.0.tar.gz --repo seatlock-cardano/seatlock
```

## Versions

Versions follow [Semantic Versioning](https://semver.org). Until 1.0.0:

- **Minor** (`0.2.0`): a change to a validator, a transaction or a datum. A
  validator change gives new script addresses, so it needs a new deployment on
  chain and new addresses in the README.
- **Patch** (`0.1.1`): anything else, such as the web app, docs or dependencies.
- **Pre-release** (`0.2.0-rc.1`): published as a pre-release, for testing
  before the real one.

The version is written in three places, which must all match the tag; the
workflow refuses a tag that does not:

- `on-chain/aiken.toml`
- `off-chain/package.json` (and its lockfile)
- `frontend/package.json` (and its lockfile)

## Cut a release

1. **Update the changelog.** On a branch, move the entries under
   `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) to a new
   `## [X.Y.Z] - YYYY-MM-DD` section, and update the links at the bottom.
2. **Set the version** everywhere:

   ```bash
   (cd off-chain && npm version X.Y.Z --no-git-tag-version)
   (cd frontend && npm version X.Y.Z --no-git-tag-version)
   sed -i.bak '2s/^version = ".*"/version = "X.Y.Z"/' on-chain/aiken.toml && rm on-chain/aiken.toml.bak
   ```

3. **Merge** the pull request once CI passes.
4. **Tag** the merge commit on `master`, and push the tag:

   ```bash
   git checkout master && git pull
   git tag -a vX.Y.Z -m "SeatLock vX.Y.Z"
   git push origin vX.Y.Z
   ```

5. **Watch** the Release workflow in the Actions tab. When it is done, the
   release is on the Releases page, with the changelog section on top and the
   merged pull requests listed under it, grouped by label (see
   [`.github/release.yml`](.github/release.yml)).
6. **Deploy** it (next section).

If the workflow fails, fix the problem on `master`, delete the tag
(`git push origin :vX.Y.Z && git tag -d vX.Y.Z`) and tag again. If it failed
only after the release was created, run the workflow by hand from the Actions
tab with the tag: it replaces the files and keeps the notes.

## Deploy, and go back

The server keeps each deployed build in its own folder, and the site is a link
to one of them. Switching builds only moves that link: it takes a second, and
nginx needs no reload. From a checkout of this repository:

```bash
export DEPLOY_HOST=root@your-server

./deploy/deploy.sh v0.2.0      # deploy a release
./deploy/deploy.sh --list      # what the server keeps, and what is live
./deploy/deploy.sh --rollback  # back to the build that was live before
./deploy/deploy.sh v0.1.0      # back to any release (from the server's copy if it has one)
```

To deploy a release, the script downloads its web app from GitHub, checks it
against `SHA256SUMS`, and installs it. After every switch it asks the site for
`/version.json`. **If the site does not answer as the new build within about half
a minute, it switches back to the previous build by itself** and stops with an
error.

The server keeps the five newest builds, plus the live and the previous one.
Which build is online is also shown in the site's footer, and at
[seatlock.site/version.json](https://seatlock.site/version.json).

`./deploy/deploy.sh` with no version builds your own checkout instead, as
`dev-<git description>`. Use it to try something on the server; deploy a
release for anything that stays.

### If the site is down

1. Go back first, find the cause after: `./deploy/deploy.sh --rollback`, or
   `./deploy/deploy.sh vX.Y.Z` for the last release you trust.
2. Check `https://seatlock.site/version.json` shows the build you expect.
3. If the app loads but cannot read the chain, the cause is not the build: see
   [deploy/README.md](deploy/README.md#if-the-site-is-down).

## Hotfix

Fix on a branch from `master` as usual, then release a patch version (`X.Y.Z+1`)
with the steps above. Until it is out, go back to the last good release.
