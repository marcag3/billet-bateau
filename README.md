# Billet Bateau

Local-first **program operations + public booking** platform for seasonal boat activities. Staff use an offline-capable admin PWA (Quasar + TanStack DB + PowerSync); guests use a public catalog and checkout without payment in v1.

**Stack:** Laravel 13 API · Vue 3 · Quasar · PostgreSQL + PostGIS · Redis · PowerSync · RustFS (dev) / Cloudflare R2 (prod) · Docker Compose (Sail dev / `deploy/` prod).

**Health (2026-05-31):** `191` PHPUnit tests passing. **Target launch:** week of 2026-06-07 (staging install in progress). Schema changes are **new migrations only** (live DB).

---

## Project status (PM view)

### v1 launch decisions (locked 2026-05-31)

| Topic              | Decision                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Launch**         | Next week; **staging** environment being installed now (`deploy/` + CI images)                                                                        |
| **Locales**        | **English + French** (UI + booking confirmation email follow active locale)                                                                             |
| **Tenancy**        | **Multi-program** — users see programs via `program_user`; no change needed for v1                                                                    |
| **Payment**        | **None** — reservations only                                                                                                                          |
| **Admin contexts** | **Two for v1:** **Edit** (catalog/schedule) + **Control** (day ops). **No separate check-in context** — routes/layout may remain but are out of v1 UX |
| **Check-in UX**    | Lives in **Control** only: associate bookings to a _Départ_ via **QR scan** or **manual check-in** button                                             |
| **Guides**         | **Required for v1** — admin CRUD + PowerSync uplink (sync down already exists)                                                                        |
| **`check_ins`**    | **Required** — one row per booking per voyage; PowerSync sync + uplink; backs control-panel check-in                                                  |
| **Staff roles**    | **None** — any authenticated program member can do all admin ops                                                                                      |
| **Voyage start**   | **Manual only** — staff start a _Départ_ from the control board                                                                                       |
| **Offline**        | Control + edit must work offline for synced data via PowerSync                                                                                        |

### What “v1” means (technical)

| Decision            | Choice                                                                         |
| ------------------- | ------------------------------------------------------------------------------ |
| Check-in data model | `check_ins` (booking ↔ voyage) + `passengers` (one row per person on manifest) |
| Voyage lifecycle    | Client → PowerSync upload (no REST `startVoyage` / `markArrived`)              |

### Feature matrix

| Area                                 | Status                 | Notes                                                                                                                  |
| ------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Public catalog**                   | Done                   | `GET /api/public/programs`, program detail by `slug`                                                                   |
| **Public booking (no payment)**      | Done                   | Trip → tickets → contact; capacity, ticket min/max, dependency ratio, custom questions; confirmation email (EN/FR)     |
| **Program edit context**             | Done                   | Program, boats, guides, **products** (catalog SKU: boat type + _parcours_ + media), ticket types, template days, trip calendar |
| **_Parcours_ (water routes)**        | Done                   | Leaflet polyline editor in product/water-route dialogs; PowerSync sync + uplink                                        |
| **PowerSync (sync + uplink)**        | Mostly done            | See [Synced data](#synced-data) — `check_ins` uplink not wired; guides uplink + edit-context CRUD done                  |
| **Control context (ops + check-in)** | In progress            | Day board, _Départ_, manifest, walk-ins — **missing:** QR check-in, manual check-in button, `check_ins` workflow       |
| **Check-in context (separate)**      | **Dropped v1**         | Do not ship; hide nav links if needed — all check-in in Control                                                        |
| **Guides**                           | Done                   | Edit-context list/create/edit; PowerSync sync + uplink (`guides`)                                                      |
| **`check_ins` + QR**                 | **Blocked for launch** | DB exists; not in PowerSync; no QR encode/scan on booking reference yet                                                |
| **HTTP voyage API**                  | Not in v1              | Voyage lifecycle via PowerSync upload                                                                                  |
| **i18n**                             | Mostly done            | EN/FR via vue-i18n + Laravel JSON lang; finish any new control/guide screens as they ship                              |
| **Payment / PWYC amounts**           | Out of v1              | PWYC label only; no amount capture                                                                                     |

### Sprint backlog (launch week)

Priority order for **staging → production** next week:

| #   | Work item                                                                                                                               | Owner hint |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 1   | **Staging smoke** — compose up, migrate, `storage:configure`, PowerSync URL, mail test booking                                          | Ops        |
| 2   | **`check_ins` PowerSync** — add to `sync-config.yaml`, client collection, `ApplyCheckInPowerSyncCrudAction`, tests                      | Backend    |
| 3   | **Control: manual check-in** — pick booking on trip card → create `check_ins` + manifest `passengers` from `booking_tickets`            | Frontend   |
| 4   | **Control: QR check-in** — booking reference in confirmation (email/UI); scanner on control board resolves booking → same check-in path | Full stack |
| 5   | ~~**Guides CRUD**~~ — edit-context list/create/edit, uplink `guides`, EN/FR copy                                                        | Full stack |
| 6   | **Hide check-in context** — remove/hide `checkin-context` nav; document two-context v1                                                  | Frontend   |
| 7   | **i18n sweep** — control, guides, check-in: add keys to `en.ts` / `fr.ts` for any new screens                                         | Frontend   |
| 8   | **E2E dry run** — public book → control board → QR or manual check-in → _Départ_ → arrive; offline replay                               | QA         |

**Launch gate:** items 1–5 + 8 green on staging; 6–7 before prod cutover.

Deferred past v1: separate check-in context, payment, PWYC amounts, per-passenger checkout, schedule overrides.

### Reference plans

| Document                                                                                                                                     | Purpose                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| [`docs/superpowers/plans/2026-05-27-public-booking-flow-completion.md`](docs/superpowers/plans/2026-05-27-public-booking-flow-completion.md) | Public booking — **complete** (phases 0–3)                |
| [`AGENTS.md`](AGENTS.md)                                                                                                                     | Agent/dev conventions (Laravel Boost, PowerSync pitfalls) |

---

## Architecture

```mermaid
flowchart LR
  subgraph public [Public SPA]
    PH[PublicHomePage]
    PD[PublicProgramDetailPage]
  end
  subgraph admin [Admin PWA offline]
    EC[Edit context]
    CC[Control context]
  end
  API[Laravel API]
  PS[PowerSync]
  PG[(PostgreSQL)]
  public -->|read-only REST| API
  admin -->|Sanctum + upload| API
  admin <-->|sync| PS
  PS --> PG
  API --> PG
  CC -->|QR or manual check-in| CC
```

| Bundle     | Entry                              | Auth            |
| ---------- | ---------------------------------- | --------------- |
| **Public** | `/`, `/programs/:slug`             | None            |
| **Admin**  | `/programs`, program-scoped routes | Sanctum session |

**PowerSync streams** (`deploy/config/powersync/sync-config.yaml`):

- `user_scope` (auto) — programs list, `guides` (read)
- `program_scope` — requires `program_id` from router (`activeProgramIdRef`); all program ops data

If `program_scope` never subscribes, program data stays empty — see `resources/js/powersync/app-powersync.runtime.ts` and router guard `meta.requiresSelectedProgram`.

### Synced data

**Downlink (representative):** `programs`, `boat_types`, `boats`, `products`, `trips`, `water_routes`, template stack, `ticket_types`, `bookings`, `booking_tickets`, `voyages`, `voyage_boat`, `voyage_guide`, `passengers`, `check_ins`, `guides`.

**Uplink** (`POST /api/powersync/upload`, types in `App\PowerSync\PowerSyncCrudType`): programs, products, boats, boat types, trips, water routes, templates, ticket types, **bookings**, booking tickets, **voyages**, voyage_boat, voyage_guide, **passengers**, **guides**, **check_ins**.

Staff walk-ins and check-in bookings use uplink `bookings` from control panel; public guests use `POST /api/public/…/bookings`.

### Program admin contexts (v1)

After selecting a program, staff use **two** contexts:

| Context     | URL                           | Purpose                                                                                      |
| ----------- | ----------------------------- | -------------------------------------------------------------------------------------------- |
| **Edit**    | `/programs/:id/edit-context/` | Catalog & schedule: program, boats, products, **guides**, ticket types, template days, trips |
| **Control** | `…/control-context/control`   | Day ops: board, _Départs_, **check-in** (QR + manual), manifest, walk-ins                    |

`checkin-context` routes exist in code but are **not part of v1** — check-in ships only inside Control.

Context layouts set shell behavior (nav, program switch policy) via Pinia `appLayout` while mounted.

### Domain model (short)

- **Program** — season/event container; `slug` for public URLs; `booking_questions` JSON for checkout.
- **Product** — sellable offering: links `boat_type_id` + `water_route_id` (+ banner). **Trip** references `product_id` (not boat type directly).
- **Trip** (_Sortie_) — concrete departure: `scheduled_departure_at`, capacity; optional `template_day_slot_id` (provenance only).
- **WaterRoute** (_Parcours_) — reusable PostGIS `LineString` + `duration_minutes`.
- **Voyage** (_Départ_) — on-water execution, one per trip and sharing its id; optional `trip_id`; required `water_route_id` (may differ from trip’s planned route).
- **Booking** / **booking_tickets** — reservation + line items; ticket dependency rules on `ticket_types`.

**Bilingual UI terms (code stays English; labels in `resources/js/utilities/locales/`):**

| Model        | Fr (i18n)          |
| ------------ | ------------------ |
| `Boat`       | Embarcation        |
| `BoatType`   | Type d'embarcation |
| `WaterRoute` | Parcours           |
| `Trip`       | Sortie             |
| `Voyage`     | Départ             |

### Ticket dependency ratio

Configured per `ticket_types` (`depends_on_ticket_type_id`, `max_per_reference_ticket`). Validated in `CreatePublicBookingAction` and `public-booking-validation.ts`. Example: max 2 child tickets per 1 adult in cart.

---

## Local development

```bash
cp .env.example .env
php artisan key:generate
# Sail (see compose.yaml): docker compose up -d
php artisan migrate
npm install && npm run dev
```

Tests: `php artisan test --compact` (uses `DB_DATABASE=testing`; PostGIS extension required for geometry tests).

PowerSync + RustFS + Mailpit ports: see [Compose-only variables](#compose-only-not-laravel) below.

---

## Deployment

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
docker compose exec production php artisan migrate --force
```

**Later deploys:** pull the new image and restart — no config copy unless you are reprovisioning Postgres.

**Disaster recovery:** [`docs/disaster-recovery.md`](docs/disaster-recovery.md) — backups, PostgreSQL restore, full server rebuild, PostGIS + PowerSync pitfalls.

**Object storage (R2):** create a bucket, enable public access (custom domain or `r2.dev`), set bucket CORS (`GET`, `HEAD`, `PUT`; expose `ETag`; your SPA origin). All object-storage settings live in `deploy/.env`.

### CI (`.github/workflows/build.yml`)

Push to `main` or `staging*` → production image (Laravel + embedded PowerSync) + Sentry release (Laravel + Vue) on `main`. Repository secrets: `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_LARAVEL_PROJECT`, `SENTRY_VUE_PROJECT`, `VITE_SENTRY_DSN`. Set `SENTRY_LARAVEL_DSN` in `deploy/.env`.

---

## Configuration

Environment files hold **secrets** and **per-environment URLs**. Other values default from `config/*.php` or Compose.

Copy `.env.example` → `.env` (Sail). Copy `deploy/.env.example` → `deploy/.env` (prod). Run `php artisan key:generate` after creating `.env`.

### Required

| Variable                   | Dev | Production | Notes                               |
| -------------------------- | --- | ---------- | ----------------------------------- |
| `APP_KEY`                  | ✓   | ✓          | `php artisan key:generate`          |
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
| `SANCTUM_STATEFUL_DOMAINS` |     | ✓          | SPA host(s), comma-separated        |
| `POWERSYNC_PUBLIC_URL`     |     | ✓          | Browser PowerSync URL               |
| `POWERSYNC_JWT_SECRET`     |     | ✓          | HS256; must match PowerSync service |
| `POWERSYNC_ADMIN_API_TOKEN` |     | ✓          | **Required.** Bearer token for Diagnostics API; shared by Laravel and `service.yaml` `api.tokens` |
| `MAIL_HOST`                |     | ✓          | Booking confirmation email          |

### Injected by Docker Compose

Usually omit from `.env`:

| Variable       | Dev (`laravel.test`) | Production (`production`\*)         |
| -------------- | -------------------- | ----------------------------------- |
| `DB_HOST`      | `pgsql`              | `pgsql`                             |
| `REDIS_HOST`   | `redis`              | `redis`                             |
| `AWS_ENDPOINT` | `http://rustfs:9000` | R2 endpoint in `deploy/.env`        |
| `MAIL_*`       | Mailpit              | —                                   |

\*Also `production-schedule`, `production-queue`, `powersync`. The `powersync` service gets `PS_*` URIs from Compose (defaulting from `DB_*`). `laravel.test` and `production-schedule` read PowerSync settings from Laravel config (`.env`); see optional `POWERSYNC_*_URI` overrides below. `laravel.test` also bind-mounts `deploy/config/powersync` at `/config` for `powersync:compact`.

### Optional overrides

| Variable                       | Default                 | Config                   |
| ------------------------------ | ----------------------- | ------------------------ |
| `APP_NAME`                     | `Laravel`               | `config/app.php`         |
| `APP_ENV`                      | `production`            | `config/app.php`         |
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
| `AWS_DEFAULT_REGION`           | `us-east-1` (dev) / `auto` (R2) | `config/filesystems.php` |
| `AWS_BUCKET`                   | `app`                   | `config/filesystems.php` |
| `AWS_USE_PATH_STYLE_ENDPOINT`  | `true`                  | `config/filesystems.php` |
| `AWS_CORS_ALLOWED_ORIGINS`     | `*`                     | `config/filesystems.php` |
| `POWERSYNC_PUBLIC_URL`         | `http://localhost:6080` | `config/powersync.php`   |
| `POWERSYNC_JWT_SECRET`         | dev placeholder (local/testing only; required in production) | `config/powersync.php`   |
| `POWERSYNC_JWT_KID`            | `local-dev`             | `config/powersync.php`   |
| `POWERSYNC_JWT_AUDIENCE`       | `powersync-dev`         | `config/powersync.php`   |
| `POWERSYNC_ADMIN_API_TOKEN`    | `powersync-local-admin-token` (local/testing only; required in production) | `config/powersync.php` + `deploy/config/powersync/service.yaml` |
| `POWERSYNC_DATA_SOURCE_URI`    | `postgresql://powersync:{DB_PASSWORD}@pgsql:5432/{DB_DATABASE}?sslmode=disable` | `config/powersync.php` (replication DB; `powersync` user shares `DB_PASSWORD`) |
| `POWERSYNC_STORAGE_SOURCE_URI` | `postgresql://{DB_USERNAME}:{DB_PASSWORD}@pgsql:5432/powersync_storage?sslmode=disable` | `config/powersync.php` (bucket storage DB) |
| `POWERSYNC_ADMIN_API_URL`      | `http://powersync:8080` | `config/powersync.php` (internal Docker hostname) |
| `POWERSYNC_DIAGNOSTICS_CHECK_ENABLED` | `true`           | `config/powersync.php` (`false` disables scheduled poll) |
| `POSTGRES_MAX_SLOT_WAL_KEEP_SIZE` | `8GB`              | `deploy/compose.yaml` `pgsql` command (raise if `PSYNC_S1146` / slot invalidation) |
| `SANCTUM_STATEFUL_DOMAINS`     | localhost + host        | `config/sanctum.php`     |
| `MAIL_MAILER`                  | `log`                   | `config/mail.php`        |
| `MAIL_FROM_ADDRESS`            | `hello@example.com`     | `config/mail.php`        |
| `SENTRY_LARAVEL_DSN`           | disabled                | `config/sentry.php`      |
| `SENTRY_RELEASE`               | image `github.sha`      | `config/sentry.php`      |
| `SENTRY_ENVIRONMENT`           | `production` in image   | `config/sentry.php`      |
| `SENTRY_TRACES_SAMPLE_RATE`    | —                       | `config/sentry.php`      |
| `VITE_SENTRY_DSN`              | disabled                | `resources/js/sentry.ts` |
| `VITE_SENTRY_RELEASE`          | image `github.sha`      | `resources/js/sentry.ts` |
| `VITE_SENTRY_SEND_DEFAULT_PII` | `true`                  | `resources/js/sentry.ts` |
| `MEDIA_TRUSTED_ORIGINS`        | —                       | `config/media.php` (extra SW image origins) |

### Compose-only (not Laravel)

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

Dev: `php artisan storage:configure` creates the RustFS bucket, public read policy, and CORS after `compose up` (also run from `.devcontainer/post-create.sh`). Console: `http://localhost:9001` (`rustfsadmin` / `rustfsadmin` unless overridden via `AWS_*`).

Tests: `DB_DATABASE=testing`; DB created by `deploy/config/pgsql/create-testing-databases.sql` — run `CREATE EXTENSION postgis;` there if geometry tests fail.

---

## Key code locations

| Concern          | Location                                                               |
| ---------------- | ---------------------------------------------------------------------- |
| Public API       | `routes/api.php`, `PublicProgramController`, `PublicBookingController` |
| PowerSync upload | `PowerSyncUploadController`, `app/Actions/PowerSync/*`                 |
| Sync SQL         | `deploy/config/powersync/sync-config.yaml`                             |
| Admin router     | `resources/js/router/index.ts`                                         |
| Control panel    | `AppProgramControlPanelPage.vue`, `useControlPanel*` composables       |
| Public checkout  | `PublicProgramDetailPage.vue`, `public-booking-validation.ts`          |
| Collections      | `resources/js/powersync/*.collection.ts`                               |

---

## Backlog (condensed)

### Done (high level)

- Architecture: edit + control contexts (+ legacy check-in routes unused in v1)
- PowerSync infrastructure + program-scoped sync for catalog and ops entities
- Public read-only catalog + guest booking + confirmation email
- Admin: programs, boats, products, ticket types, templates, trip calendar, water routes (map editor)
- Control panel: day board, voyage start/arrive, walk-ins, passenger manifest on trip cards
- PHPUnit: PostGIS, PowerSync upload suites, public API/policy tests

### Later

- Payment (Stripe), PWYC amounts, per-passenger checkout fields
- Schedule overrides (holidays), extras (e-ticket, thank-you mail)
- Formal policy matrix on every route (today: guest vs staff + program membership on upload)
