# ADR-013 — Deployment: one 6DAiNAS-OS tile on the company's server, behind the main website's Cloudflare Tunnel

Status: Accepted (OD-008, 2026-12-30). Built, checked on the server and live at `https://one.webshopify.in` since the owner added the route on 2026-12-30 (WSO-030) · Date: 2026-12-30 · Deciders: Founder

## Context

The owner decided on 2026-12-30 (OD-008):

1. Webshopify One uses the Cloudflare connection that already serves `www.webshopify.in`.
2. Everything runs as a single application tile on the company's server, which runs 6DAiNAS-OS (a CasaOS-style system).

The company's deployment policy for that server applies: one Docker Compose application; a gateway that is the tile's main service and the only one with a published port; web, API and PostgreSQL on an internal network; no host port for PostgreSQL; `/` to the web server and `/api` to the API; data that survives container replacement; production images, not development mounts; the definition under `infra/casaos/`; separate identifiers, ports, secrets and volumes for staging and production; working behind an HTTPS proxy or a Cloudflare Tunnel; and real tests before a deployment is called verified.

What was found on the server on 2026-12-30:

| Fact | Detail |
| --- | --- |
| The main website | Compose project `webshopify-india`, started from its repository folder: `web`, `gateway` (NGINX on `127.0.0.1:4080`) and `cloudflared` |
| The tunnel | Managed at Cloudflare: its routes are stored there, not in a file on the server. The container holds only a token that lets it run the tunnel |
| Routes today | `webshopify.in`, `www.webshopify.in` and `api.webshopify.in`, all to `http://nginx:80` on the Docker network `webshopify-net` |
| Access to change routes | None on the server: no Cloudflare sign-in, no API token. A route is added in the Cloudflare dashboard by the account owner |
| Docker networks | The server runs many applications and Docker's own address pools are used up: a new network must name its address range |

The earlier plan (`System-Architecture.md`) was rented machines in an India region. It stays the path for growth; see Consequences.

## Decision

### 1. One Compose application

`infra/casaos/docker-compose.yml` is the whole deployment:

| Service | What it is | Reachable from |
| --- | --- | --- |
| `gateway` | NGINX. The tile's main service and its only published port (`127.0.0.1:4090`) | This server, and the tunnel |
| `web` | The Angular server: entry site and application | The gateway |
| `api` | The NestJS API under `/api` | The gateway |
| `postgres` | PostgreSQL 18.7. No host port. Data in a named volume | The API, the migration step, the backup service |
| `migrate` | Runs once at every start and exits: creates or updates the application's database role, then applies pending migrations | — |
| `backup` | One encrypted backup a day into a folder of the server, old ones removed, and a restore drill every week | — |

Not in the tile yet, and why:

- **Worker and Valkey.** Nothing uses them yet: the worker is an empty scaffold and no code connects to Valkey. ADR-008 stays the design; they join the tile with the first job that needs a queue.
- **Customer websites (`sites-web`).** They never live under the product's own host (ADR-011); they wait for OD-011.

### 2. The same Cloudflare connection

The gateway joins the main website's Docker network `webshopify-net` under the name `webshopify-one-gateway`. The tunnel that already runs there needs one more route:

`one.webshopify.in` → `http://webshopify-one-gateway:80`

There is no second tunnel, and no tunnel token in this repository or in the tile.

Two rules keep the two products apart on the shared network:

- Only the gateway is on it. The tile's own network is internal: no route to the internet and none from outside the tile.
- The gateway finds its own containers by names that exist nowhere else (`wso-web`, `wso-api`). The main website already has services called `web` and `gateway` there; a container on two networks can be handed either one for the same name.

### 3. Images

One build file (`infra/docker/Dockerfile`) makes the images for the gateway, the web server, the API (which also runs the migration step) and the backup service. `node scripts/deploy/release.mjs` builds them on the server, tags them with the date and the commit (`2026.12.30-4f152b4`), starts the tile and checks it. Images of earlier versions stay on the server, so going back is one command.

The API image is refused at build time if its bundle loads a package that was not installed beside it.

### 4. Secrets

`node scripts/deploy/init-env.mjs` writes `infra/casaos/.env` on the server with fresh random values: the two database passwords, the signing secret and the backup passphrase. The file is readable by its owner only, Git ignores it, and the script never overwrites it. The Compose file holds no secret. The API receives only the address of the application role, which cannot bypass row-level security; the owner role is known to the migration step and the backup service.

### 5. What the gateway does

| Rule | Detail |
| --- | --- |
| Host names | Answers for the public host and for `localhost` and `127.0.0.1` (checks made on the server). Any other host name gets no answer at all. The web server is always shown the public host name |
| Visitor's address | Taken from Cloudflare's `CF-Connecting-IP`, which a visitor cannot forge through Cloudflare; passed on as the only forwarded address |
| Limits | Asking for a sign-in code: 20 a minute per visitor address. The API as a whole: 30 a second per address. Over the limit: HTTP 429 |
| Headers on pages | HSTS, no framing, no content-type guessing, referrer policy, permissions policy, and a content policy that allows scripts, styles, fonts and requests from this site only; a script or style written into a page needs that request's nonce (ADR-016, since WSO-034) |
| Caching | Files with a hash in their name: one year. Other files: one hour. Pages and API answers: never stored |
| Language of `/` and `/pricing` | Chosen before any page is sent: the language chosen on this device (cookie `wso_lang`), otherwise Tamil if the browser lists it, otherwise English. This closes ISS-025 |
| One address per page | An address with a trailing slash goes to the one without |
| Search engines | `X-Robots-Tag: noindex, nofollow` on everything until the owner opens the site (one line in the settings file). Staging keeps it for good |
| Request ids | One id per request, the same in the gateway's log and the API's; for a page it is also the nonce of its content policy (ADR-016) |
| The gateway's own container | Since WSO-034: a read-only file system, every capability dropped except the four NGINX needs, no new privileges |

### 6. Staging beside production

The same Compose file with another settings file (`node scripts/deploy/init-env.mjs --staging`): its own identifier, port, network name, address range, secrets, database volume and backup folder. Nothing is shared with production.

### 7. Hardening

The API and the web server run as an unprivileged user, on a read-only file system, with every Linux capability dropped. No container may gain privileges. Each container keeps at most 30 MB of logs.

### 8. Backups

The `backup` service writes one AES-256 encrypted backup a day into `/DATA/AppData/webshopify-one/backups` (a different disk from Docker's on this server), keeps 14 days, and every week restores the newest one into a scratch database and compares every table with the live one. The service turns unhealthy when a backup is late or failed, or a drill failed.

The backups are on this server only. Where the off-server copy goes is OD-028.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| A tunnel of its own inside the tile | Against the owner's direction, and one more token to guard |
| Route through the main website's NGINX | Couples two products: a mistake in one configuration takes both down, and each release would touch the other's files |
| A separate shared network that the tunnel and every gateway join | Cleaner naming, but it needs a change to the main website's tunnel container and a restart of it. It can be done later by changing one setting (`WSO_EDGE_NETWORK`) |
| Migrations run by the API when it starts | The API would hold the owner role's password |
| A Docker volume for backups | Same disk as the database, and invisible to the server's own copy jobs |

## Consequences

**Good**

- No new hosting cost, and the server is the company's own.
- One command releases a version; one command goes back.
- The same checks run on every change in CI, so the deployment cannot break unnoticed.

**To be clear about**

- **One server.** One machine, one power line, one internet line. When it is off, the site and the back office are off. The targets in `System-Architecture.md` (99.5 percent availability, at most 15 minutes of lost data) are not met by this setup: a failure can lose up to a day of data until backups are more frequent or write-ahead logs are archived. This is right for development, demonstrations and pilots. Moving to rented machines in an India region is decided again before general availability, or earlier when a paying shop depends on it; the tile moves as it is.
- **Shared tunnel.** If the tunnel is down, both sites are down.
- **Depends on the main website's network.** The tile starts only when `webshopify-net` exists. If the main website's stack is ever removed together with its network, start it again first.
- **Content policy.** Closed by ADR-016 (WSO-034, 2026-12-30): a nonce for every request, written into each page by the gateway; `'unsafe-inline'` is gone. When this record was written the pages still needed it.
- **Not yet on the tile's link in the 6DAiNAS-OS dashboard.** The tile is bound to the loopback address like the main website's, so its link opens only on the server itself. The public address is the way in.

## Verification

Recorded in `Docs/Project/TEST_LOG.md` under WSO-030: the checks through the gateway (`scripts/deploy/smoke.mjs`), a real browser over HTTPS under the public host name with a local stand-in for Cloudflare (`scripts/deploy/browser-check.mjs`), replacement of every container with the data intact, the rate limit, the closed database, and the backup with its restore drill. The route through Cloudflare was added by the owner on 2026-12-30 and checked the same day from the internet: the checks through the gateway, and a real browser in both languages, read-only. The route was first entered with the main website's service (`http://nginx:80`) and answered 502 until its service URL was corrected; how to read what the tunnel holds is in the runbook.
