# Configuration

Environment files hold **secrets** and **per-environment URLs**. Other values default from `config/*.php` or Compose.

Dev: copy `.env.example` → `.env`, which works as it is, then run `composer setup` in the container ([steps](../README.md#try-it-on-your-computer)). Production: copy `deploy/.env.example` → `deploy/.env`.

## Required

| Variable                   | Dev | Production | Notes                               |
| -------------------------- | --- | ---------- | ----------------------------------- |
| `APP_KEY`                  | ✓   | ✓          | Dev: `composer setup` fills it in   |
| `DB_DATABASE`              | ✓   | ✓          | Postgres container                  |
| `DB_USERNAME`              | ✓   | ✓          |                                     |
| `DB_PASSWORD`              | ✓   | ✓          |                                     |
| `AWS_ACCESS_KEY_ID`        | ✓   | ✓          | RustFS dev / R2 API token           |
| `AWS_SECRET_ACCESS_KEY`    | ✓   | ✓          |                                     |
| `AWS_URL`                  | ✓   | ✓          | Public object URL base              |
| `AWS_ENDPOINT`             |     | ✓          | R2 S3 API (`https://…r2.cloudflarestorage.com`) |
| `AWS_ENDPOINT_PUBLIC`      | ✓   | ✓          | Presigned upload host               |
| `PRODUCTION_IMAGE`         |     | ✓          | `deploy/.env` only                  |
| `APP_URL`                  |     | ✓          | HTTPS                               |
| `TRUSTED_PROXIES`          |     | ✓          | Addresses or CIDR ranges of the proxies in front of the app, comma-separated (`config/trustedproxy.php`). Without it, all visitors share the same request limits |
| `SANCTUM_STATEFUL_DOMAINS` |     | ✓          | SPA host(s), comma-separated        |
| `POWERSYNC_PUBLIC_URL`     |     | ✓          | Browser PowerSync URL               |
| `POWERSYNC_JWT_SECRET`     |     | ✓          | HS256; must match PowerSync service |
| `POWERSYNC_ADMIN_API_TOKEN` |     | ✓          | **Required.** Bearer token for Diagnostics API; shared by Laravel and `service.yaml` `api.tokens` |
| `MAIL_MAILER`              |     | ✓          | Emails to guests and staff: `resend` with `RESEND_API_KEY`, or `smtp` with `MAIL_HOST` |

## Hosts of the containers

`compose.yaml` (dev) and `deploy/compose.yaml` (production) set `DB_HOST` and `REDIS_HOST`, so leave them out of the `.env` files.

| Variable       | Dev                            | Production (`production`\*)  |
| -------------- | ------------------------------ | ---------------------------- |
| `DB_HOST`      | `pgsql`                        | `pgsql`                      |
| `REDIS_HOST`   | `redis`                        | `redis`                      |
| `AWS_ENDPOINT` | `http://rustfs:9000` (default) | R2 endpoint in `deploy/.env` |
| `MAIL_*`       | Mailpit (in `.env.example`)    | In `deploy/.env`             |

\*Also `production-schedule`, `production-queue`. The `powersync` service gets `PS_*` URIs from Compose (defaulting from `DB_*`). `laravel.test` and `production-schedule` read PowerSync settings from Laravel config (`.env`); see optional `POWERSYNC_*_URI` overrides below. `laravel.test` also bind-mounts `deploy/config/powersync` at `/config` for `powersync:compact`.

## Optional overrides

| Variable                       | Default                 | Config                   |
| ------------------------------ | ----------------------- | ------------------------ |
| `APP_NAME`                     | `Laravel` (`Billet Bateau` in both examples) | `config/app.php` ([the name of the app](#the-name-of-the-app)) |
| `APP_ENV`                      | `production` (`local` in `.env.example`) | `config/app.php`         |
| `APP_DEBUG`                    | `false`                 | `config/app.php`         |
| `APP_URL`                      | `http://localhost`      | `config/app.php`         |
| `DB_CONNECTION`                | `pgsql`                 | `config/database.php`    |
| `DB_HOST`                      | `127.0.0.1`             | `config/database.php`    |
| `DB_PORT`                      | `5432`                  | `config/database.php`    |
| `SESSION_DRIVER`               | `redis`                 | `config/session.php`     |
| `QUEUE_CONNECTION`             | `redis`                 | `config/queue.php`       |
| `CACHE_STORE`                  | `redis`                 | `config/cache.php`       |
| `FILESYSTEM_DISK`              | `s3`                    | `config/filesystems.php` |
| `REDIS_HOST`                   | `127.0.0.1`             | `config/database.php`    |
| `AWS_DEFAULT_REGION`           | `auto` (`us-east-1` in `.env.example`) | `config/filesystems.php` |
| `AWS_BUCKET`                   | `app`                   | `config/filesystems.php` |
| `AWS_USE_PATH_STYLE_ENDPOINT`  | `true`                  | `config/filesystems.php` |
| `AWS_CORS_ALLOWED_ORIGINS`     | `*`                     | `config/filesystems.php` |
| `POWERSYNC_PUBLIC_URL`         | `http://localhost:6080` | `config/powersync.php`   |
| `POWERSYNC_JWT_SECRET`         | dev placeholder (local/testing only; required in production) | `config/powersync.php`   |
| `POWERSYNC_JWT_KID`            | `local-dev`             | `config/powersync.php`   |
| `POWERSYNC_JWT_AUDIENCE`       | `powersync-dev`         | `config/powersync.php`   |
| `POWERSYNC_JWT_TTL_SECONDS`    | `300`                   | `config/powersync.php`   |
| `POWERSYNC_ADMIN_API_TOKEN`    | `powersync-local-admin-token` (local/testing only; required in production) | `config/powersync.php` + `deploy/config/powersync/service.yaml` |
| `POWERSYNC_DATA_SOURCE_URI`    | `postgresql://powersync:{DB_PASSWORD}@pgsql:5432/{DB_DATABASE}?sslmode=disable` | `config/powersync.php` (replication DB; `powersync` user shares `DB_PASSWORD`) |
| `POWERSYNC_STORAGE_SOURCE_URI` | `postgresql://{DB_USERNAME}:{DB_PASSWORD}@pgsql:5432/powersync_storage?sslmode=disable` | `config/powersync.php` (bucket storage DB) |
| `POWERSYNC_ADMIN_API_URL`      | `http://powersync:8080` | `config/powersync.php` (internal Docker hostname) |
| `POWERSYNC_DIAGNOSTICS_CHECK_ENABLED` | `true`           | `config/powersync.php` (`false` disables scheduled poll) |
| `POWERSYNC_COMPACT_NODE_OPTIONS` | `--max-old-space-size-percentage=80` | `config/powersync.php` (Node options of `powersync:compact`) |
| `POSTGRES_MAX_SLOT_WAL_KEEP_SIZE` | `8GB`              | `deploy/compose.yaml` `pgsql` command (raise if `PSYNC_S1146` / slot invalidation) |
| `SANCTUM_STATEFUL_DOMAINS`     | localhost + host        | `config/sanctum.php`     |
| `MAIL_MAILER`                  | `log`                   | `config/mail.php`        |
| `MAIL_FROM_ADDRESS`            | `hello@example.com`     | `config/mail.php`        |
| `MAIL_FROM_NAME`               | `APP_NAME`              | `config/mail.php`        |
| `MAIL_PORT`                    | `2525`                  | `config/mail.php` (`smtp`) |
| `MAIL_USERNAME` / `MAIL_PASSWORD` | —                    | `config/mail.php` (`smtp`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | —          | `config/services.php` (staff sign in with Google; the button shows once the ID is set) |
| `GOOGLE_REDIRECT_URI`          | `{APP_URL}/auth/google/callback` | `config/services.php` |
| `BOOKING_HOLD_MINUTES`         | `30`                    | `config/bookings.php` (seats held while guests confirm their email address) |
| `BOOKING_MAX_ACTIVE_PER_CUSTOMER` | `2`                  | `config/bookings.php`    |
| `CUSTOMER_LOGIN_LINK_MINUTES`  | `30`                    | `config/bookings.php`    |
| `SENTRY_LARAVEL_DSN`           | disabled                | `config/sentry.php`      |
| `SENTRY_RELEASE`               | image `github.sha`      | `config/sentry.php`      |
| `SENTRY_ENVIRONMENT`           | `production` in an image of `main`, else `staging`; build argument of the image | `config/sentry.php`, `resources/js/sentry.ts` |
| `SENTRY_TRACES_SAMPLE_RATE`    | —                       | `config/sentry.php`      |
| `VITE_SENTRY_DSN`              | disabled; build argument of the image | `resources/js/sentry.ts`, `config/csp.php` |
| `CSP_ENFORCE`                  | `false` (reported in the browser console only) | `config/csp.php` |
| `VITE_SENTRY_RELEASE`          | image `github.sha`      | `resources/js/sentry.ts` |
| `VITE_SENTRY_SEND_DEFAULT_PII` | `false`; build argument of the image | `resources/js/sentry.ts` (`true` sends IP addresses, cookies and request bodies) |
| `MEDIA_TRUSTED_ORIGINS`        | —                       | `config/media.php` (extra origins of photos: the pages may show them, by the Content Security Policy, and devices keep them from the next version that they install) |

Apart from those that Compose sets in the containers, the other variables that `config/*.php` reads are standard ones of Laravel and its packages.

## The name of the app

`APP_NAME` is in the page titles, the previews of shared links and the emails. The Redis prefix, the cache prefix and the session cookie are also made from it, unless they have their own variable. On a server that runs already, adding or changing it alone signs everyone out and leaves the queued emails under the old prefix, never sent. Keep the present values in `deploy/.env` at the same time. For a server that had no `APP_NAME`:

```dotenv
APP_NAME="Billet Bateau"
REDIS_PREFIX=laravel-database-
CACHE_PREFIX=laravel-cache-
SESSION_COOKIE=laravel-session
```

With an earlier name, replace `laravel` with that name in lower case, with hyphens for the spaces (`Billet Bateau` → `billet-bateau`).

## Compose-only (not Laravel)

Root `compose.yaml` port forwards:

| Variable                         | Default |
| -------------------------------- | ------- |
| `APP_PORT`                       | `80`    |
| `VITE_PORT`                      | `5173`  |
| `FORWARD_DB_PORT`                | `5432`  |
| `FORWARD_REDIS_PORT`             | `6379`  |
| `FORWARD_POWERSYNC_PORT`         | `6080`  |
| `FORWARD_RUSTFS_PORT`            | `9000`  |
| `FORWARD_RUSTFS_CONSOLE_PORT`    | `9001`  |
| `FORWARD_MAILPIT_PORT`           | `1025`  |
| `FORWARD_MAILPIT_DASHBOARD_PORT` | `8025`  |
| `WWWUSER` / `WWWGROUP`           | `1000`  |

The browser reaches the sync and the images at the addresses in `.env`. With another port for one of them, also set its address: `POWERSYNC_PUBLIC_URL` for `FORWARD_POWERSYNC_PORT`, `AWS_URL` and `AWS_ENDPOINT_PUBLIC` for `FORWARD_RUSTFS_PORT`. With another `APP_PORT`, set `APP_URL`, which the links in the emails use.

Dev: `php artisan storage:configure` creates the RustFS bucket, public read policy, and CORS (`composer setup` runs it). Console: `http://localhost:9001` (`rustfsadmin` / `rustfsadmin` unless overridden via `AWS_*`).

Tests: `DB_DATABASE=testing`; DB created by `deploy/config/pgsql/create-testing-databases.sql` — the migrations enable PostGIS in it.
