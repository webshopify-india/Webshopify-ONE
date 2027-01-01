# syntax=docker/dockerfile:1.7
#
# Production images for the Webshopify One tile (ADR-013). One build, three targets:
#   api      NestJS API; the same image runs the one-time migration step
#   engine   the server side of new features, in Rust (ADR-052)
#   web      Angular server for the entry site and the application
#   gateway  NGINX, the only container with a published port
#   backup   daily encrypted backups and a weekly restore drill, with the database's own tools
#
# Build from the repository root:
#   docker build -f infra/docker/Dockerfile --target api -t webshopify-one-api:<version> .
# or let Compose do it: docker compose -f infra/casaos/docker-compose.yml build

ARG NODE_IMAGE=node:22-bookworm-slim
ARG NGINX_IMAGE=nginx:1.28-alpine
# Same version as the database service of the tile: pg_dump and pg_restore must match the server.
ARG POSTGRES_IMAGE=postgres:18.7-alpine
ARG PNPM_VERSION=10.33.2
# Of the same Debian as the Node image: what it builds runs there.
ARG RUST_IMAGE=rust:1.97-slim-bookworm
# Builds programs that need nothing beside them: their image holds those files and no other.
ARG RUST_STATIC_IMAGE=rust:1.97-alpine

# ---- Toolchain ---------------------------------------------------------------
FROM ${NODE_IMAGE} AS toolchain
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NX_DAEMON=false \
    NX_NO_CLOUD=true \
    NG_CLI_ANALYTICS=false
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /repo

# ---- Dependencies (cached until the lockfile changes) -------------------------
FROM toolchain AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=wso-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---- Build -------------------------------------------------------------------
FROM deps AS build
COPY . .
# The API bundle carries the workspace libraries. Its build also writes, beside it, a
# package.json and a pruned lockfile that list only the packages the bundle loads.
RUN pnpm nx run-many -t build --projects=api,admin-web

# ---- The program that makes pictures smaller (ADR-051) --------------------------
FROM ${RUST_IMAGE} AS pictures
ENV CARGO_BUILD_JOBS=2
WORKDIR /pictures
COPY apps/pictures/Cargo.toml apps/pictures/Cargo.lock ./
COPY apps/pictures/src ./src
RUN --mount=type=cache,id=wso-cargo,target=/usr/local/cargo/registry \
    cargo build --release --locked

# ---- API: production dependencies only ---------------------------------------
FROM toolchain AS api-deps
WORKDIR /app
COPY --from=build /repo/dist/apps/api/package.json /repo/dist/apps/api/pnpm-lock.yaml /repo/dist/apps/api/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=wso-pnpm-store,target=/pnpm/store \
    pnpm install --prod --frozen-lockfile
# The image is refused here, not at start, if the bundle loads a package that was not installed.
COPY --from=build /repo/dist/apps/api/main.js ./main.js
COPY infra/docker/check-bundle-modules.cjs ./check-bundle-modules.cjs
RUN node check-bundle-modules.cjs main.js && rm check-bundle-modules.cjs main.js

# ---- API ---------------------------------------------------------------------
FROM ${NODE_IMAGE} AS api
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    PORT=3000 \
    APP_VERSION=${APP_VERSION}
WORKDIR /app
COPY --from=api-deps /app/node_modules ./node_modules
COPY --from=build /repo/dist/apps/api/ ./
COPY --from=pictures /pictures/target/release/pictures ./pictures
ENV PICTURES_BIN=/app/pictures
# The migration step runs from this image: same code, same driver.
COPY scripts/db/migrate.mjs scripts/db/ensure-roles.mjs ./scripts/db/
COPY infra/db/migrations ./infra/db/migrations
USER node
EXPOSE 3000
CMD ["node", "main.js"]

# ---- Engine ------------------------------------------------------------------
FROM ${RUST_STATIC_IMAGE} AS engine-build
# Other people work on the server that builds this.
ENV CARGO_BUILD_JOBS=2
RUN apk add --no-cache musl-dev
WORKDIR /engine
COPY apps/engine/Cargo.toml apps/engine/Cargo.lock ./
COPY apps/engine/src ./src
RUN --mount=type=cache,id=wso-cargo-static,target=/usr/local/cargo/registry \
    cargo build --release --locked
# The picture program once more, as one file that needs nothing beside it: the engine starts it (ADR-051, ADR-054).
WORKDIR /pictures
COPY apps/pictures/Cargo.toml apps/pictures/Cargo.lock ./
COPY apps/pictures/src ./src
RUN --mount=type=cache,id=wso-cargo-static,target=/usr/local/cargo/registry \
    cargo build --release --locked

FROM scratch AS engine
ARG APP_VERSION=dev
ENV PORT=3000 \
    API_URL=http://wso-api:3000 \
    PICTURES_BIN=/pictures \
    APP_VERSION=${APP_VERSION}
COPY --from=engine-build /engine/target/release/engine /engine
COPY --from=engine-build /pictures/target/release/pictures /pictures
# Nobody: there is no list of users in this image.
USER 65534:65534
EXPOSE 3000
ENTRYPOINT ["/engine"]

# ---- Web ---------------------------------------------------------------------
FROM ${NODE_IMAGE} AS web
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    PORT=4000 \
    APP_VERSION=${APP_VERSION}
WORKDIR /app
# The server bundle is self-contained and looks for ../browser beside itself.
COPY --from=build /repo/dist/apps/admin-web ./
USER node
EXPOSE 4000
CMD ["node", "server/server.mjs"]

# ---- Gateway -----------------------------------------------------------------
FROM ${NGINX_IMAGE} AS gateway
# Only WSO_* settings are filled into the template when the container starts.
ENV NGINX_ENVSUBST_FILTER=^WSO_
COPY infra/gateway/default.conf.template /etc/nginx/templates/default.conf.template
# Written to /etc/nginx/conf.d/wso-web-headers.inc: not a .conf file, so it is included only where named.
COPY infra/gateway/web-headers.inc.template /etc/nginx/templates/wso-web-headers.inc.template
COPY infra/gateway/proxy.conf /etc/nginx/snippets/wso-proxy.conf
EXPOSE 80

# ---- Backup --------------------------------------------------------------------
FROM ${POSTGRES_IMAGE} AS backup
RUN apk add --no-cache nodejs openssl
ENV NODE_ENV=production \
    BACKUP_DIR=/backups
WORKDIR /app
# The database driver, as installed for the API.
COPY --from=api-deps /app/node_modules ./node_modules
COPY scripts/db/lib.mjs scripts/db/backup.mjs scripts/db/restore-drill.mjs scripts/db/backup-loop.mjs ./scripts/db/
ENTRYPOINT []
CMD ["node", "scripts/db/backup-loop.mjs"]
