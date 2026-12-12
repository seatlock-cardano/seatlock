#!/bin/sh
# Put the web app online: build it for preprod, copy it to a server running
# nginx, and turn on its site. Safe to run again for every update.
#
#   DEPLOY_HOST=root@your-server ./deploy/deploy.sh
#
# With KOIOS_TOKEN_FILE=path/to/token, it also installs a Koios token on the
# server, so the app's requests count against that token's limit. The token
# stays on the server: it never reaches the browser or this repository.
set -eu

: "${DEPLOY_HOST:?Set DEPLOY_HOST, for example root@203.0.113.7}"
ROOT=$(cd "$(dirname "$0")/.." && pwd)

token=
if [ -n "${KOIOS_TOKEN_FILE:-}" ]; then
  token=$(tr -d '[:space:]' < "$KOIOS_TOKEN_FILE")
  case "$token" in
    eyJ*.*.*) ;;
    *) echo "$KOIOS_TOKEN_FILE does not hold a Koios token." >&2; exit 1 ;;
  esac
fi

# A devnet's INDEXER_URL in ../.env would point the app at localhost.
echo "Building the web app for preprod..."
INDEXER_URL= CARDANO_NETWORK=preprod just -f "$ROOT/frontend/Justfile" build

echo "Copying it to $DEPLOY_HOST..."
rsync -az --delete "$ROOT/frontend/dist/" "$DEPLOY_HOST:/var/www/seatlock.new/"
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
rm -rf /var/www/seatlock.old
if [ -d /var/www/seatlock ]; then mv /var/www/seatlock /var/www/seatlock.old; fi
mv /var/www/seatlock.new /var/www/seatlock
# nginx -t refuses a broken setup before it can affect the server's other sites.
nginx -t
systemctl reload nginx
REMOTE

echo "Done."
