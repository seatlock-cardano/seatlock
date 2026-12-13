#!/bin/sh
# Put the web app online, or go back to an earlier build. See deploy/README.md.
#
#   ./deploy/deploy.sh v0.1.0       deploy a published release (download, verify, switch)
#   ./deploy/deploy.sh              build this checkout and deploy it
#   ./deploy/deploy.sh --rollback   go back to the build that was live before
#   ./deploy/deploy.sh --list       the builds kept on the server
#
# Set DEPLOY_HOST (for example root@203.0.113.7). DEPLOY_URL is where the site
# answers, https://seatlock.site by default: after each switch the script
# checks it, and goes back to the previous build if the new one does not answer.
#
# With KOIOS_TOKEN_FILE=path/to/token, it also installs a Koios token on the
# server, so the app's requests count against that token's limit. The token
# stays on the server: it never reaches the browser or this repository.
set -eu

: "${DEPLOY_HOST:?Set DEPLOY_HOST, for example root@203.0.113.7}"
DEPLOY_URL=${DEPLOY_URL:-https://seatlock.site}
REPOSITORY=${REPOSITORY:-seatlock-cardano/seatlock}
# Where releases are downloaded from; change it only for a mirror.
RELEASE_BASE=${RELEASE_BASE:-https://github.com/$REPOSITORY/releases/download}
NETWORK=preprod
ROOT=$(cd "$(dirname "$0")/.." && pwd)

on_server() { ssh "$DEPLOY_HOST" sh -s -- "$@" < "$ROOT/deploy/server.sh"; }

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}

# The site answers, and says it is the build we expect.
healthy() {
  i=0
  while [ $i -lt 5 ]; do
    i=$((i + 1))
    online=$(curl -fsS --max-time 10 "$DEPLOY_URL/version.json?check=$$-$i" 2>/dev/null |
      sed -n 's/^ *"version": *"\(.*\)",*$/\1/p') || true
    if [ "$online" = "$1" ] && curl -fsS --max-time 10 -o /dev/null "$DEPLOY_URL/"; then
      return 0
    fi
    sleep 3
  done
  echo "$DEPLOY_URL does not answer as build $1 (it says: ${online:-nothing})." >&2
  return 1
}

# Check a build that was just switched to; if it fails, switch back.
check_or_roll_back() {
  if healthy "$1"; then
    echo "Online: $DEPLOY_URL is build $1."
    return 0
  fi
  echo "Going back to the previous build..." >&2
  on_server rollback >&2 || true
  exit 1
}

# The nginx site and the Koios token. Run on every deploy; changes nothing that is set.
setup_server() {
  token=
  if [ -n "${KOIOS_TOKEN_FILE:-}" ]; then
    token=$(tr -d '[:space:]' < "$KOIOS_TOKEN_FILE")
    case "$token" in
      eyJ*.*.*) ;;
      *) echo "$KOIOS_TOKEN_FILE does not hold a Koios token." >&2; exit 1 ;;
    esac
  fi
  scp -q "$ROOT/deploy/nginx.conf" "$DEPLOY_HOST:/tmp/seatlock.site.conf"
  if [ -n "$token" ]; then
    printf 'proxy_set_header Authorization "Bearer %s";\n' "$token" |
      ssh "$DEPLOY_HOST" 'umask 077 && cat > /etc/nginx/seatlock-koios.conf'
  fi
  ssh "$DEPLOY_HOST" sh -s <<'REMOTE'
set -eu
# No token yet: Koios without a key.
[ -f /etc/nginx/seatlock-koios.conf ] || echo 'proxy_set_header Authorization "";' > /etc/nginx/seatlock-koios.conf
chmod 600 /etc/nginx/seatlock-koios.conf
# Installed only once, so the HTTPS lines certbot adds to it are kept.
[ -f /etc/nginx/sites-available/seatlock.site ] || mv /tmp/seatlock.site.conf /etc/nginx/sites-available/seatlock.site
rm -f /tmp/seatlock.site.conf
ln -sf /etc/nginx/sites-available/seatlock.site /etc/nginx/sites-enabled/seatlock.site
# nginx -t refuses a broken setup before it can affect the server's other sites.
nginx -t 2>/dev/null
systemctl reload nginx
REMOTE
}

# Copy a web app archive to the server and make it live.
install() {
  name=$1 archive=$2
  remote="/tmp/seatlock-web-$name.tar.gz"
  scp -q "$archive" "$DEPLOY_HOST:$remote"
  on_server install "$name" "$remote"
}

case "${1:-}" in
  --list)
    on_server list
    ;;

  --rollback)
    on_server rollback
    name=$(on_server current)
    # No automatic switch back here: that would return to the build being left.
    healthy "$name" && echo "Online: $DEPLOY_URL is build $name."
    ;;

  v[0-9]*)
    tag=$1
    setup_server
    if on_server has "$tag"; then
      # Already on the server: switching back to it takes a second.
      echo "Build $tag is on the server already; switching to it."
      on_server switch "$tag"
    else
      asset="seatlock-web-$NETWORK-$tag.tar.gz"
      base="$RELEASE_BASE/$tag"
      work=$(mktemp -d)
      trap 'rm -rf "$work"' EXIT
      echo "Downloading release $tag..."
      curl -fsSL -o "$work/$asset" "$base/$asset" ||
        { echo "Release $tag has no $asset. See https://github.com/$REPOSITORY/releases" >&2; exit 1; }
      curl -fsSL -o "$work/SHA256SUMS" "$base/SHA256SUMS"
      (cd "$work" && grep "  $asset\$" SHA256SUMS | sha256 -c - >/dev/null) ||
        { echo "$asset does not match the release's SHA256SUMS. Not deploying it." >&2; exit 1; }
      echo "Checksum verified."
      install "$tag" "$work/$asset"
    fi
    check_or_roll_back "$tag"
    ;;

  "")
    CARDANO_NETWORK=$NETWORK "$ROOT/deploy/package.sh"
    archive=$(ls "$ROOT"/release/seatlock-web-"$NETWORK"-*.tar.gz)
    name=$(basename "$archive" .tar.gz)
    name=${name#seatlock-web-"$NETWORK"-}
    setup_server
    install "$name" "$archive"
    check_or_roll_back "$name"
    ;;

  *)
    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
