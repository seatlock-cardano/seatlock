# Putting the web app online

The web app is static files. The only thing it needs from a server is the
`/chain` path, which forwards its requests to [Koios](https://koios.rest) on
preprod, as Vite's dev server does on your machine. So any server with nginx can
host it; no Node process runs there.

It runs at **https://seatlock.site**.

## What you need

- A server with nginx and certbot, and SSH access to it with a key.
- A domain whose `@` and `www` A records point to the server.
- [`just`](https://just.systems) and Node on your machine, as for any build.

## Deploy or update

```bash
DEPLOY_HOST=root@your-server ./deploy/deploy.sh
```

The script builds the app for preprod and copies it to `/var/www/seatlock`.
The first time, it also adds the nginx site in [`nginx.conf`](nginx.conf).
It runs `nginx -t` before reloading, so a mistake can't take down the
server's other sites.

The first time, also turn on HTTPS:

```bash
ssh root@your-server certbot --nginx -d seatlock.site -d www.seatlock.site --redirect
```

To serve another domain, change `server_name` in `nginx.conf` before the first
deploy.

## Koios token

Without a token, every visitor's request reaches Koios from the server's
address and shares the public limit. A free token raises it to 50,000
requests a day. To get one, connect a wallet on the
[Koios profile page](https://koios.rest/Profile.html). Save the token in a file
outside the repository, then pass that file to the script:

```bash
DEPLOY_HOST=root@your-server KOIOS_TOKEN_FILE=~/koios-preprod.token ./deploy/deploy.sh
```

The token is stored on the server in `/etc/nginx/seatlock-koios.conf`, which
only root can read. The server adds it to each request it forwards, so it never
reaches the browser. Never commit it.
