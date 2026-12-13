# Putting the web app online

The web app is static files. The only thing it needs from a server is the
`/chain` path, which forwards its requests to [Koios](https://koios.rest) on
preprod, as Vite's dev server does on your machine. So any server with nginx can
host it; no Node process runs there.

It runs at **https://seatlock.site**. Which build is online is shown in the
site's footer and at [/version.json](https://seatlock.site/version.json).

| File | What it does |
|---|---|
| [`deploy.sh`](deploy.sh) | Deploys a release or your checkout, lists builds, goes back. Run it on your machine. |
| [`server.sh`](server.sh) | The part that runs on the server: installs and switches builds. `deploy.sh` sends it over SSH. |
| [`package.sh`](package.sh) | Builds everything from scratch and packs the release files into `release/`. |
| [`nginx.conf`](nginx.conf) | The nginx site, installed on the first deploy. |

## What you need

- A server with nginx and certbot, and SSH access to it with a key.
- A domain whose `@` and `www` A records point to the server.
- `curl` on your machine. To deploy your own checkout rather than a release,
  also [Aiken](https://aiken-lang.org) and Node, as for any build.

## Deploy, list, go back

```bash
export DEPLOY_HOST=root@your-server

./deploy/deploy.sh v0.1.0      # deploy a published release
./deploy/deploy.sh             # build this checkout and deploy it
./deploy/deploy.sh --list      # the builds on the server; * marks the live one
./deploy/deploy.sh --rollback  # back to the build that was live before
```

On the server, each build has its own folder, and the site is a link to one:

```
/var/www/seatlock-releases/v0.1.0/
/var/www/seatlock-releases/v0.2.0/
/var/www/seatlock -> seatlock-releases/v0.2.0     what nginx serves
```

Switching builds replaces that link in one step, so the site is never half
updated, and nginx needs no reload. The five newest builds are kept, and always
the live and the previous one.

After each switch, `deploy.sh` asks `$DEPLOY_URL/version.json` (by default
`https://seatlock.site`) which build is online. If the site does not answer as
the new build, it switches back to the previous one by itself.

A release is downloaded from GitHub and checked against its `SHA256SUMS` before
it is installed. Releases, and how to make one, are in
[RELEASING.md](../RELEASING.md).

The first deploy also adds the nginx site in [`nginx.conf`](nginx.conf), and
keeps the site that was online, if any, as the build `before-releases`. It runs
`nginx -t` before reloading, so a mistake can't take down the server's other
sites. Then turn on HTTPS:

```bash
ssh root@your-server certbot --nginx -d seatlock.site -d www.seatlock.site --redirect
```

To serve another domain, change `server_name` in `nginx.conf` before the first
deploy, and set `DEPLOY_URL`.

## If the site is down

1. **Go back first**: `./deploy/deploy.sh --rollback`, or
   `./deploy/deploy.sh vX.Y.Z` for the last release you trust. It takes seconds
   when the server still has that build.
2. **The page does not load at all**: nginx itself. On the server,
   `nginx -t` and `systemctl status nginx`, and the log in
   `/var/log/nginx/error.log`.
3. **The page loads but shows no events**: the chain, not the build. Check
   `https://seatlock.site/chain/tip` answers. A 401 or 429 means the Koios token
   expired or ran out (see below); a 5xx means Koios is down, and the app comes
   back by itself when it is up.

## Koios token

Without a token, every visitor's request reaches Koios from the server's
address and shares the public limit. A free token raises it to 50,000
requests a day. To get one, connect a wallet on the
[Koios profile page](https://koios.rest/Profile.html). Save the token in a file
outside the repository, then pass that file to the script:

```bash
DEPLOY_HOST=root@your-server KOIOS_TOKEN_FILE=~/koios-preprod.token ./deploy/deploy.sh v0.1.0
```

The token is stored on the server in `/etc/nginx/seatlock-koios.conf`, which
only root can read. The server adds it to each request it forwards, so it never
reaches the browser. Never commit it.
