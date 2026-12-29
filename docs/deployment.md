# Deployment

Production: Docker Compose under `deploy/` (`deploy/compose.yaml`, `deploy/.env.example`).

PowerSync is **embedded in `PRODUCTION_IMAGE`** (`sync-config.yaml` and `service.yaml` are baked at `/config/`). The `powersync` service uses the same image with `start -r unified`. Daily bucket compaction runs at 03:00 via `production-schedule` (`powersync:compact`). Replication health is polled every 10 minutes (`powersync:diagnostics-check` → Sentry when `errors[]` is non-empty). Dev bind-mounts `deploy/config/powersync` on `powersync` and `laravel.test` (for `powersync:compact`); Laravel reads PowerSync settings from `.env` via `config/powersync.php`.

**First install** (empty Postgres volume): copy the Postgres bootstrap script so `pgsql` can create the PowerSync role on init:

```bash
cd deploy
mkdir -p config/pgsql
cp /path/to/repo/deploy/config/pgsql/create-powersync-user.sh config/pgsql/
```

Copy `deploy/.env.example` → `deploy/.env`, set `PRODUCTION_IMAGE`, R2 credentials, and secrets (`openssl rand -hex 16` for `APP_KEY`, `openssl rand -base64 48` for `POWERSYNC_JWT_SECRET`, `openssl rand -base64 32` for `POWERSYNC_ADMIN_API_TOKEN`). Both PowerSync secrets are required: `deploy/compose.yaml` refuses to start without them.

```bash
docker compose pull && docker compose up -d
```

The `production` container runs the migrations each time it starts (`AUTORUN_ENABLED`), and `powersync` waits until it is healthy.

**Later deploys:** run the same command — no config copy unless you are reprovisioning Postgres.

**Disaster recovery:** [`docs/disaster-recovery.md`](disaster-recovery.md) — backups, PostgreSQL restore, full server rebuild, PostGIS + PowerSync pitfalls.

**Object storage (R2):** create a bucket, enable public access (custom domain or `r2.dev`), set bucket CORS (`GET`, `HEAD`, `PUT`; allow the headers `Content-Type` and `Cache-Control`; expose `ETag`; your SPA origin). Without `GET`, the photos show, but devices do not keep them for when they are offline. All object-storage settings live in `deploy/.env`.

## CI

`.github/workflows/build.yml`: push to `main` or `staging*` → production image (Laravel + embedded PowerSync) + source maps of the app to Sentry + Sentry release (Laravel + Vue) on `main`. Repository secrets: `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_LARAVEL_PROJECT`, `SENTRY_VUE_PROJECT`, `VITE_SENTRY_DSN`. Set `SENTRY_LARAVEL_DSN` in `deploy/.env`.

`.github/workflows/test.yml`: push to `staging`, or a pull request → npm peer dependencies, ESLint, knip, typecheck, Vitest, Pint, PHPStan and PHPUnit, then a check that the generated Wayfinder and Boost files are up to date.

`.github/workflows/audit.yml`: push to `staging` or `main`, a pull request, and every day → known vulnerabilities in the production dependencies of Composer and npm.

`.github/workflows/quick-start.yml`: push to `staging` that changes the setup → plays the commands of « Try it on your computer » in `README.md` on an empty machine.
