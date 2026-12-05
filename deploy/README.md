# Deploying GrabLab CMS `v1.0.0` (Docker `--read-only` & Grisp Production Guide)

This directory contains the hardened production deployment template for **GrabLab CMS `v1.0.0`**, built on **GRAB (`>= v1.0.1`, verified on `1.1.0`)**, **Grisp**, and **Grex JS `v1.0.0`**.

> Keep credentials in a private per-site file at `~/.config/grablab/<site>.env`. Keep that file outside the checkout and restrict access to the account that launches GrabLab.

---

## 1. Architecture of the `--read-only` Profile

[`docker-compose.yml`](docker-compose.yml) runs the container root filesystem in strict read-only mode (`read_only: true`, equivalent to `docker run --read-only`), drops all Linux capabilities (`cap_drop: ["ALL"]`), disables privilege escalation (`no-new-privileges:true`), and permits writes **only** to three host-mounted runtime paths:

| Host Path | Container Path | Purpose | GRAB Permission / Env Link |
|---|---|---|---|
| `../storage` | `/app/storage` | SQLite database file (`storage/grablab.db`) when not using external PostgreSQL / MariaDB | `--db-config /app/grab.data.json --allow-db main:read-write` |
| `../uploads` *(or `../storage/uploads`)* | `/app/uploads` | Sanitized binary media uploads (`.png`, `.jpg`, `.webp`, `.gif`, `.pdf`) | `--allow-write /app/uploads` & `GRABLAB_UPLOAD_DIR=/app/uploads` |
| `../public/grex` | `/app/public/grex` | Served at `/static/grex/` — writable mount for Grex runtime bundles & Grex Theme Builder (`grex-builder`) `tokens.css` updates | `--allow-read /app` & `--static /app/public` (`server.asset`) |

To store media in `./storage/uploads`, change the volume mount to `../storage/uploads:/app/storage/uploads:rw` and set `GRABLAB_UPLOAD_DIR=/app/storage/uploads` in the site `.env`. Compose uses that directory for the GRAB write permission.

---

## 2. Site settings and credentials

From the GrabLab checkout, copy [`.env.example`](../.env.example) to `.env` and set `GRAB_PROJECT_NAME` to your site's slug. Keep upload settings, the trusted proxy, and optional Compose settings such as `GRABLAB_PORT` and `GRABLAB_WORKERS` in that file.

```sh
cp -n .env.example .env
site=grablab # Match GRAB_PROJECT_NAME in your .env.
install -d -m 700 "$HOME/.config/grablab"
(
  umask 077
  set -C
  master_key=$(openssl rand -hex 32) &&
    printf 'GRABLAB_MASTER_KEY=%s\n' "$master_key" > "$HOME/.config/grablab/$site.env"
)
```

The last command creates a private file for a new installation and refuses to overwrite an existing one. For an existing installation, move the credentials already in use to the private file and remove their old entries from the site `.env`. Remove any unused `POSTGRES_PASSWORD` and `REDIS_PASSWORD` entries. Preserve the current master key so GrabLab can still decrypt stored OAuth credentials.

The default SQLite database and memory cache need no passwords. To use PostgreSQL or Redis, adapt the [PostgreSQL manifest](grab.data.postgres.example.json) or [Redis manifest](grab.platform.redis.example.json) for your service, then mount it read-only as `/app/grab.data.json` or `/app/grab.platform.json`, respectively. The `password_env` fields name the variables GRAB reads from the process environment. Compose loads both from the same private file that holds `GRABLAB_MASTER_KEY`.

- With the sample manifests, add `GRABLAB_APP_PASSWORD` for PostgreSQL and `GRABLAB_REDIS_PASSWORD` for Redis. To use site-specific names such as `ALLENMILES_APP_PASSWORD` and `ALLENMILES_REDIS_PASSWORD`, set each `password_env` field to the matching name in the private file.
- Create the primary administrator at `/setup` on first launch. If your image supports an unattended bootstrap, put `GRABLAB_ADMIN_EMAIL`, `GRABLAB_ADMIN_PASSWORD`, and `GRABLAB_ADMIN_NAME` in the private file as well.

After migrating the database, start Compose from the checkout root. It uses the project name to locate the private file. Set `GRABLAB_SECRET_FILE` in the site `.env` if you need to specify its absolute path.

```sh
docker compose --env-file .env -f deploy/docker-compose.yml up -d
```

---

## 3. First-Time Database Migration & Seed

Run cumulative migrations (`001` → `002` → `003`) and idempotent starter seeding once before accepting traffic. For Compose, prefix each `grab` command below with `docker compose --env-file .env -f deploy/docker-compose.yml run --rm grablab-cms` from the checkout root. The migration and server then use the same private file.

```sh
# 1. Apply migrations (SQLite default shown; swap grab.data.json for PostgreSQL/MariaDB)
grab migrate --db-config /app/grab.data.json --allow-db main:migrate /app/migrations/001_schema.grab
grab migrate --db-config /app/grab.data.json --allow-db main:migrate /app/migrations/002_auth_schema.grab
grab migrate --db-config /app/grab.data.json --allow-db main:migrate /app/migrations/003_v04_schema.grab

# (Or run 003_v04_schema.grab directly on a fresh empty database, as it includes versions [1, 2, 3].)
# For PostgreSQL: use migrations/003_v04_schema_postgres.grab
# For MariaDB:    use migrations/003_v04_schema_mariadb.grab

# 2. Optional idempotent starter content, fields, categories & menus
grab run --db-config /app/grab.data.json --allow-db main:read-write /app/migrations/seed.grab
```

---

## 4. Direct CLI (`--read-only` Container / Grisp Bare-Metal)

For a manual Linux launch, import the site settings and trusted private file before starting GRAB. Use shell-compatible assignments in both files, with single quotes around values containing spaces, dollar signs, or hash signs. The direct Docker example below passes credentials by variable name. When using the PostgreSQL or Redis manifest, pass its `password_env` variable by name as well. With bare-metal GRAB, use local paths in your site settings and run `grab serve` in the same shell so it inherits the exported variables.

```sh
set -a
. ./.env
. "${GRABLAB_SECRET_FILE:-$HOME/.config/grablab/$GRAB_PROJECT_NAME.env}"
set +a

docker run --rm -d \
  --name grablab-cms \
  --read-only \
  --cap-drop=ALL \
  --security-opt=no-new-privileges:true \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  -p "127.0.0.1:${GRABLAB_PORT:-8080}:8080" \
  -v "$(pwd)/storage:/app/storage:rw" \
  -v "$(pwd)/uploads:$GRABLAB_UPLOAD_DIR:rw" \
  -v "$(pwd)/public/grex:/app/public/grex:rw" \
  --env GRAB_PROJECT_NAME \
  --env GRABLAB_MASTER_KEY \
  --env GRABLAB_UPLOAD_DIR \
  --env GRABLAB_MAX_UPLOAD_BYTES \
  grablab-cms:v1.0.0 \
  grab serve \
    --addr 0.0.0.0:8080 \
    --allow-public \
    --allow-scripts \
    --diagnostics production \
    --log-format json \
    --trusted-proxy "$GRABLAB_TRUSTED_PROXY" \
    --allow-read /app \
    --allow-write "$GRABLAB_UPLOAD_DIR" \
    --allow-env GRABLAB_MASTER_KEY,GRABLAB_UPLOAD_DIR,GRABLAB_MAX_UPLOAD_BYTES \
    --db-config /app/grab.data.json \
    --allow-db main:read-write \
    --platform-config /app/grab.platform.json \
    --allow-cache cms:read-write \
    --allow-cache cms:limit \
    --static /app/public \
    --max-body-bytes 15728640 \
    /app/src/app.grab
```

### Multi-Worker Grisp Scaling (`--workers`)
- Pass `--workers <N> --worker-base-port 18080` to fan out concurrent Grisp HTTP workers on consecutive loopback ports (`18080..18080+N-1`) behind an external upstream balancer (Caddy or Nginx).
- For multi-worker deployments (`N > 1`), switch `grab.data.json` to PostgreSQL or MariaDB and set `--trusted-proxy` to your upstream balancer's loopback/private CIDR.

### Opt-In Zero-Plugin E-Commerce Webhook Profile (`v1.1.0`)
- Standard CMS deployments use `grab.platform.json` with zero required webhook secrets.
- When enabling storefront checkout and signed payment webhooks:
  1. Run schema migration `004` (`migrations/004_commerce_schema.grab`) and `migrations/seed_commerce.grab`.
  2. Prepare GRAB's native `commerce` event inbox tables:
     ```sh
     grab migrate --platform-config deploy/grab.platform.commerce.json --db-config grab.data.json --events-store commerce --allow-db main:migrate --allow-events commerce:work
     ```
  3. Set `GRABLAB_PAYMENT_WEBHOOK_SECRET` (at least 16 characters) in the private site file. During rotation, put the new value in `GRABLAB_PAYMENT_WEBHOOK_SECRET_NEXT` in the same file and add that variable name to `webhooks.payment.keys` in `deploy/grab.platform.commerce.json`.
  4. Boot with `--platform-config deploy/grab.platform.commerce.json --allow-env ...,GRABLAB_PAYMENT_WEBHOOK_SECRET --allow-events commerce:accept --allow-events commerce:work`.
  5. **Important Multi-Worker Note:** GRAB's SQLite event store is single-process. Production stores running `--workers > 1` while accepting webhooks MUST configure PostgreSQL or MariaDB in `grab.data.json`.
  6. **Optional External Sweep Cron:** Traffic-driven commerce sweeps run automatically (`<= 1` run per 5 min across all workers); high-volume sites may also trigger `grab run --db-config grab.data.json --allow-db main:read-write scripts/commerce_sweep.grab`.

### Health & Readiness Checks
- **Liveness:** `GET /_health` → `200 OK` (`{"status":"ok"}`)
- **Readiness:** `GET /_ready` → `200 OK` (`{"status":"ready","in_flight":0,"max_concurrency":64}`)
