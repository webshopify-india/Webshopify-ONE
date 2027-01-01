# Runbook: Running Webshopify One as a tile on the company's server

Status: In force since 2026-12-30 (WSO-030, ADR-013) · Owner: Founder

This is how the product is installed, updated, checked and backed up on the 6DAiNAS-OS server, and how `one.webshopify.in` is connected to it through the Cloudflare Tunnel of `www.webshopify.in`.

Every command is run from the project folder on the server.

## What runs

```mermaid
flowchart LR
  V[Visitor] --> CF[Cloudflare]
  CF --> T[cloudflared of the main website]
  subgraph net[Docker network webshopify-net]
    T --> MG[main website gateway]
    T --> G[webshopify-one-gateway]
  end
  subgraph tile[Tile webshopify-one, own internal network]
    G --> W[web]
    G --> A[api]
    A --> P[(postgres)]
    M[migrate, once per start] --> P
    B[backup, daily] --> P
  end
  B --> F["Folder on another disk: /DATA/AppData/webshopify-one/backups"]
```

| Piece | Where |
| --- | --- |
| The tile's definition | `infra/casaos/docker-compose.yml` |
| Its settings and secrets | `infra/casaos/.env` on the server only (Git ignores it) |
| Image build | `infra/docker/Dockerfile` |
| Gateway rules | `infra/gateway/` |
| Scripts | `scripts/deploy/` |

## First installation

The main website must be running: the tile's gateway joins its network.

```sh
node scripts/deploy/init-env.mjs     # writes infra/casaos/.env with fresh secrets; refuses to overwrite
node scripts/deploy/release.mjs      # builds the images, starts the tile, checks it through the gateway
```

Then copy `infra/casaos/.env` into the password manager. Without `WSO_BACKUP_PASSPHRASE` no backup can be restored, and without the database passwords the tile cannot read its own data.

The tile now answers on the server itself: `curl http://127.0.0.1:4090/healthz`.

## Connect one.webshopify.in (once, in Cloudflare)

Only the owner of the Cloudflare account can do this; nothing on the server holds that access.

1. In the Cloudflare dashboard go to **Networking > Tunnels** and select the tunnel that serves `www.webshopify.in`.
2. On the **Routes** tab choose **Add route**, then **Published application**.
3. Hostname: subdomain `one`, domain `webshopify.in`.
4. Service URL: `http://webshopify-one-gateway:80` (not `http://nginx:80` like the main website's routes: that name is the main website's own gateway, which refuses this host name, and the site then answers 502).
5. Save.

Cloudflare adds the DNS record itself. The tunnel picks the route up within seconds, with no restart. `https://one.webshopify.in` then shows the introduction page. (Steps as in Cloudflare's documentation, "Add a published application route", read 2026-12-30.)

To take the site offline again, delete that route. The tile keeps running on the server.

Until the owner opens the site to search engines, every page carries "do not list" (see "Switches").

## Release an update

```sh
git pull
node scripts/deploy/release.mjs
```

The version is the date and the commit, for example `2026.12.30-4f152b4`. The script stops with a message if any check fails: first the pages and headers through the gateway (`smoke.mjs`), then the containers and the settings file against the security baseline (`baseline.mjs --tile`).

**A release that fails goes back by itself** to the version before, if the new one does not become healthy or fails the checks of `smoke.mjs` (ADR-046). It does not when the release has changed the database; then read the cases below and decide. `--stay` leaves the tile as it is. The exit code is 1 either way.

**Going back** by hand to an earlier version (its images are still on the server):

```sh
node scripts/deploy/release.mjs --no-build --version 2026.12.30-4f152b4
```

This changes the programs only. Database changes are forward-only: if the newer version changed the database in a way the older one cannot read, restore a backup instead (below).

One case to know: versions before `2026.12.30-dee1dcd` do not keep the figure of each batch (`inventory.batch_stock`, ADR-017). They can read the database as it is now, but while one of them runs, entries by batch leave those figures behind the stock ledger. Go back past that version only while no shop holds stock by batch, or rebuild the figures from the ledger before a newer version runs again; no command does that yet (ISS-050).

A second case: versions before `2026.12.30-3a63c4c` do not hold a person to the branches they work at, and accept entries for a closed branch (ADR-019, ISS-058). They read the database as it is now. Go back past that version only while no shop has a second branch.

A third case: versions before `2026.12.30-1ebc0a6` know nothing of transfers between branches or of the shop's own barcodes (ADR-020, ADR-021). They read the database as it is now and leave the new tables alone, but while one of them runs, goods that are on their way between two branches are in nobody's stock and on no screen, a branch with goods on their way can be closed, and a barcode that carries a weight finds no item. Go back past that version only while no transfer is on its way.

A fourth case: versions before `2026.12.31-e5266bb` know nothing of the counters' bills (ADR-026 to ADR-029). They read the database as it is now, but while one of them runs no counter is answered: counters bill on and keep their bills, which come in when the newer version is back. Nothing is lost by it, and the owner sees no bills meanwhile.

`AUTH_SECRET` in the tile's settings also opens the second copies of the counters (ADR-028). If it is changed, files on USB sticks made before cannot be read any more: let every counter send its bills first.

## Check the tile at any time

```sh
node scripts/deploy/smoke.mjs                                           # on the server, through the gateway (read-only)
node scripts/deploy/smoke.mjs --base https://one.webshopify.in           # the same from the internet, through Cloudflare
node scripts/deploy/browser-check.mjs --public https://one.webshopify.in # a real browser in both languages (read-only)
node scripts/security/baseline.mjs --tile                                # the containers and the settings file (read-only)
docker compose --env-file infra/casaos/.env -f infra/casaos/docker-compose.yml ps -a
```

`migrate` shows as exited with code 0: it is a one-time step. Every other service should be healthy.

None of these writes anything. The checks that do write (`smoke.mjs --sign-in`, `browser-check.mjs` without `--public`, `baseline.mjs --limits`) are for a throwaway tile and refuse the production tile's settings file. What each check proves is listed in `Docs/Operations/Security-Baseline.md`.

After a release, look at the live site with the two commands that go through Cloudflare. Cloudflare writes a small script of its own into every page (its bot check) and gives it the page's nonce; if that ever stops, or another Cloudflare feature starts writing into pages, these two commands are what will say so (ADR-016).

## What mends itself, and who is told (ADR-046)

A program of the API or the web server that gives no answer at all for a minute is ended and started again. `... logs api | grep self-heal` shows when. The database and the gateway are never started again by a rule.

`node scripts/deploy/watch.mjs` takes one look and says what is wrong. To have it tell a phone (OD-035):

1. In Telegram, write to `@BotFather`, send `/newbot`, and keep the token it gives.
2. Send the new bot any message, then open `https://api.telegram.org/bot<token>/getUpdates`; the number at `chat`, `id` is the chat.
3. Add two lines to `infra/casaos/.env`: `WSO_ALERT_TELEGRAM_TOKEN=` and `WSO_ALERT_TELEGRAM_CHAT=`. Never paste the token into a chat or a ticket.
4. `node scripts/deploy/watch.mjs --test` sends one message.
5. Start it every two minutes with the server's timer, as the user who releases: `crontab -e`, then `*/2 * * * * cd "<project folder>" && node scripts/deploy/watch.mjs >> tmp/watch.log 2>&1` (with the full path of `node`).

It cannot say that the whole server is down; only something outside the server can (OD-021).

`node scripts/deploy/heal-check.mjs --env-file <file>` breaks a throwaway tile on purpose and looks whether it mends itself. It refuses the production tile.

## Give someone a sign-in code (pilot, ADR-014)

Until the SMS sender exists, the code is written to the API's log. Ask the person to enter their mobile number and press "Send code", then:

```sh
docker compose --env-file infra/casaos/.env -f infra/casaos/docker-compose.yml logs --since 10m api | grep 'One-time code'
```

The line shows the number with its middle hidden (`98xxxxxx10`) and the six digits. A code works once and for ten minutes.

## Reports of a shop's website (ADR-053)

On the server, in the repository's folder:

```
W="docker compose --env-file infra/casaos/.env -f infra/casaos/docker-compose.yml run --rm operator"
$W reports                                   # what waits, the oldest first
$W report-done 7 "looked at, nothing wrong"  # report 7 is done, the site stands
$W site-close murugan-stores "Pictures of other people without their consent"
$W site-open murugan-stores
```

The shop reads the reason as it is written here. Whoever reported is forgotten once the report is done. `node scripts/deploy/watch.mjs` says how many wait.

## Backups

The `backup` service writes one encrypted backup a day to `/DATA/AppData/webshopify-one/backups`, keeps 14 days, and once a week restores the newest one into a scratch database and compares every table with the live one.

| Question | Answer |
| --- | --- |
| Is it working? | `docker compose --env-file infra/casaos/.env -f infra/casaos/docker-compose.yml ps backup` shows healthy; `status.json` in the backup folder has the last times and results |
| A backup right now | `docker compose --env-file infra/casaos/.env -f infra/casaos/docker-compose.yml exec backup node scripts/db/backup.mjs` |
| A restore drill right now | the same with `scripts/db/restore-drill.mjs` |
| Off the server | Not arranged yet (OD-028). Until it is, a failure of the server's disks loses everything since the last copy taken by hand |

Restoring for real follows `Backup-and-Restore.md`, "Restore for real", with the commands run inside the `backup` service.

## Switches

Change the line in `infra/casaos/.env`, then apply it: `docker compose --env-file infra/casaos/.env -f infra/casaos/docker-compose.yml up -d` (only the services whose settings changed are restarted).

| Setting | Meaning |
| --- | --- |
| `WSO_ROBOTS_HEADER` | Line absent or commented: search engines are told not to list anything. `WSO_ROBOTS_HEADER=` (set to nothing): the public pages may be listed. Change it at launch (OD-025) |
| `WSO_SIGNUP_MODE` | `open`, or `closed` to refuse new shops while existing ones keep working |
| `WSO_OTP_PROVIDER` | `operator` during the pilot; the SMS sender's name when it exists (OD-029) |

## Staging beside production

```sh
node scripts/deploy/init-env.mjs --staging
node scripts/deploy/release.mjs --staging
```

Staging gets its own identifier, port (4091), network name, address range, secrets, database volume and backup folder. To reach it from outside it needs its own route in Cloudflare and its own host name; it always tells search engines not to list it.

## When something is wrong

| Sign | Cause and remedy |
| --- | --- |
| `all predefined address pools have been fully subnetted` | Docker's own address pools are used up on this server. The tile names its range (`WSO_INTERNAL_SUBNET`); pick a free `/28` if that one is taken: `docker network ls -q \| xargs docker network inspect -f '{{.Name}} {{range .IPAM.Config}}{{.Subnet}}{{end}}'` |
| `network webshopify-net ... could not be found` | The main website is not running. Start it first |
| The tile does not start and `migrate` exited with 1 | Read it: `... logs migrate`. A failed migration changes nothing (each file is one transaction) |
| The site shows Cloudflare error 502 or 1033 | The tunnel cannot reach the gateway: is the tile up, and is the route's service URL exactly `http://webshopify-one-gateway:80`? What the tunnel holds can be read on the server: `curl -s http://$(docker inspect webshopify-cloudflared -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'):20241/config` lists each host name and its service. On 2026-12-30 the route was first added with `http://nginx:80` and answered 502 for exactly this reason |
| `429 Too many requests` when asking for codes | The gateway allows 20 code requests a minute per visitor address. Wait a minute |
| `backup` is unhealthy | Read `status.json` in the backup folder and `... logs backup`. Disk full and a changed passphrase are the usual causes |

## What has been checked, and what has not

Checked on the server on 2026-12-30 (details in `Docs/Project/TEST_LOG.md`, WSO-030): the tile through its gateway; a real browser over HTTPS under the public host name with a local stand-in for Cloudflare, including sign-in and the session cookie; every container replaced with the data intact; the limit on code requests; the database closed to the server and to the internet; a backup and its restore drill.

The route through Cloudflare was added on 2026-12-30 and checked from the internet the same day: the gateway checks and a real browser in both languages, read-only. The same day the stricter content policy (ADR-016) went live and was checked the same way: Cloudflare's own script carries the page's nonce and the browser blocks nothing. Every release since is recorded in `Docs/Project/TEST_LOG.md` under "release", with what was read before and after it.

Not checked on the live site: a sign-in (it writes a person and a shop into the live data). The first sign-in by the owner is that check: open `https://one.webshopify.in`, start the demo, and read the code as described under "Give someone a sign-in code".
