# Architecture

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
  public -->|REST| API
  admin -->|Sanctum + upload| API
  admin <-->|sync| PS
  PS --> PG
  API --> PG
```

| Bundle     | Entry                                  | Auth                                                   |
| ---------- | -------------------------------------- | ------------------------------------------------------ |
| **Public** | `/`, `/programs/:slug`                 | None (a link sent by email opens `/customer/bookings`) |
| **Admin**  | `/app/programs`, program-scoped routes | Sanctum session                                        |

**PowerSync streams** (`deploy/config/powersync/sync-config.yaml`):

- `user_scope` (auto) — programs list, and the role of the user in each (`program_user`)
- `program_scope` — requires `program_id` from router (`activeProgramIdRef`); all program ops data

If `program_scope` never subscribes, program data stays empty — see `resources/js/powersync/streams.ts` and router guard `meta.requiresSelectedProgram`.

## Synced data

**Downlink:** `programs`, `program_user`, `boat_types`, `boats`, `products`, `trips`, `water_routes`, `template_days`, `template_day_slots`, `template_day_dates`, `ticket_types`, `bookings`, `booking_tickets`, `voyages`, `voyage_boat`, `voyage_guide`, `passengers`, `check_ins`, `guides`.

**Uplink** (`POST /api/powersync/upload`, types in `App\PowerSync\PowerSyncCrudType`): programs, products, boats, boat types, trips, water routes, templates, ticket types, **bookings**, booking tickets, **voyages**, voyage_boat, voyage_guide, **passengers**, **guides**, **check_ins**.

Bookings made by staff, walk-ins included, use uplink `bookings`; public guests use `POST /api/public/…/bookings`.

## Program admin contexts

After selecting a program, staff use **two** contexts:

| Context     | URL                               | Purpose                                                                                      |
| ----------- | --------------------------------- | -------------------------------------------------------------------------------------------- |
| **Edit**    | `/app/programs/:id/edit-context/` | Catalog & schedule: program, boats, products, **guides**, ticket types, template days, trips |
| **Control** | `…/control-context/control`       | Day ops: board, _Départs_, **check-in**, manifest, walk-ins                                  |

Check-in happens only inside Control. Old `checkin-context` links redirect to the control panel. Staff start each _Départ_ by hand.

Each context layout adds its own navigation to the shell.

## Domain model (short)

- **Program** — season/event container; `slug` for public URLs; `booking_questions` JSON for checkout.
- **Product** — sellable offering: links `boat_type_id` + `water_route_id` (+ banner), and sets the capacity. **Trip** references `product_id` (not boat type directly).
- **Trip** (_Sortie_) — concrete departure: `scheduled_departure_at`; optional `ticket_setup`, copied from the template day slot when the trip is created from one: online bookings must respect it, and staff are only warned.
- **WaterRoute** (_Parcours_) — reusable PostGIS `LineString` + `duration_minutes`.
- **Voyage** (_Départ_) — on-water execution, one per trip and sharing its id ([why](adr/0001-seats-derived-from-manifest.md)); optional `trip_id`; required `water_route_id` (may differ from trip’s planned route).
- **Booking** / **booking_tickets** — reservation + line items; ticket dependency rules on `ticket_types`.

**Bilingual UI terms (code stays English; labels in `resources/js/utilities/locales/`):**

| Model        | Fr (i18n)          |
| ------------ | ------------------ |
| `Boat`       | Bateau             |
| `BoatType`   | Type d'embarcation |
| `WaterRoute` | Parcours           |
| `Trip`       | Sortie             |
| `Voyage`     | Départ             |

## Ticket dependency ratio

Configured per `ticket_types` (`depends_on_ticket_type_id`, `max_per_reference_ticket`). Validated for guests in `TicketTypeDependencies` and `public-booking-validation.ts`. Example: max 2 child tickets per 1 adult in cart.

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
