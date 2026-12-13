#!/bin/sh
# Build SeatLock from scratch and pack the files a release is made of, into
# release/. The release workflow runs this on a tag; deploy.sh runs it for a
# deploy from your own checkout.
#
#   ./deploy/package.sh v0.1.0      a release: the tag must match the versions
#                                   in on-chain/aiken.toml and both package.json
#   ./deploy/package.sh             a build of this checkout, named from git
#
# It needs Aiken, Node and npm. It installs dependencies with `npm ci`, so the
# build uses exactly what the lockfiles say.
#
# What lands in release/:
#   seatlock-web-<network>-<version>.tar.gz   the web app, ready for nginx
#   seatlock-blueprint-<version>.json         the compiled validators (CIP-57)
#   seatlock-off-chain-<x.y.z>.tgz            the transaction library and CLI (npm pack)
#   SHA256SUMS                                checksums of all of the above
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/release"
NETWORK=${CARDANO_NETWORK:-preprod}

version=${1:-}
if [ -z "$version" ]; then
  version="dev-$(git -C "$ROOT" describe --tags --always --dirty)"
fi
case "$version" in
  *[!A-Za-z0-9._-]*) echo "Not a usable version name: $version" >&2; exit 1 ;;
esac

# A release tag must match what the components say they are.
case "$version" in
  v[0-9]*.[0-9]*.[0-9]*)
    want=${version#v}
    want=${want%%-*}
    offchain=$(node -p "require('$ROOT/off-chain/package.json').version")
    frontend=$(node -p "require('$ROOT/frontend/package.json').version")
    onchain=$(sed -n 's/^version = "\(.*\)"$/\1/p' "$ROOT/on-chain/aiken.toml" | head -1)
    for found in "off-chain/package.json:$offchain" "frontend/package.json:$frontend" "on-chain/aiken.toml:$onchain"; do
      if [ "${found#*:}" != "$want" ]; then
        echo "$version does not match ${found%%:*}, which says ${found#*:}." >&2
        echo "Set every component to $want before tagging. See RELEASING.md." >&2
        exit 1
      fi
    done
    ;;
esac

echo "Packing SeatLock $version for $NETWORK..."
rm -rf "$OUT"
mkdir -p "$OUT"

# 1. Validators. Consumers read ../blueprint/plutus.json (AGENTS.md, rule 1).
(cd "$ROOT/on-chain" && aiken build >/dev/null)
cp "$ROOT/on-chain/plutus.json" "$ROOT/blueprint/plutus.json"
cp "$ROOT/on-chain/plutus.json" "$OUT/seatlock-blueprint-$version.json"

# 2. Off-chain library, which bundles the blueprint and the saved deployments.
(cd "$ROOT/off-chain" && npm ci --no-fund --no-audit --loglevel=error && npm run --silent build)
(cd "$ROOT/off-chain" && npm pack --silent --pack-destination "$OUT" >/dev/null)

# 3. Web app. A devnet's INDEXER_URL in ../.env would point it at localhost.
(cd "$ROOT/frontend" && npm ci --no-fund --no-audit --loglevel=error)
(cd "$ROOT/frontend" && INDEXER_URL= CARDANO_NETWORK="$NETWORK" SEATLOCK_VERSION="$version" npm run --silent build)
web="seatlock-web-$NETWORK-$version.tar.gz"
# Files owned by root, not by whoever built them; on macOS, without Apple's
# file attributes, which GNU tar on the server would warn about.
if tar --version 2>/dev/null | grep -q GNU; then
  tar -C "$ROOT/frontend/dist" -czf "$OUT/$web" --owner=0 --group=0 .
else
  COPYFILE_DISABLE=1 tar -C "$ROOT/frontend/dist" -czf "$OUT/$web" --uid 0 --gid 0 --no-xattrs --no-mac-metadata .
fi

# 4. Checksums.
sums=$(
  cd "$OUT"
  if command -v sha256sum >/dev/null 2>&1; then sha256sum -- *; else shasum -a 256 -- *; fi
)
printf '%s\n' "$sums" > "$OUT/SHA256SUMS"

echo "Packed into release/:"
sed 's/^[0-9a-f]*  /  /' "$OUT/SHA256SUMS"
