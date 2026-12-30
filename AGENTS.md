<laravel-boost-guidelines>
=== .ai/powersync rules ===

# PowerSync

## Sync streams

`deploy/config/powersync/sync-config.yaml` defines two streams:

- **`user_scope`** (`auto_subscribe: true`): the user's programs. Always subscribed.
- **`program_scope`**: program-scoped data (template days, boats, trips, …). Needs a `program_id`.

`activeProgramIdRef` in `resources/js/powersync/powersync-runtime-state.ts` drives the `program_scope` subscription, in `streams.ts`. The router guard in `resources/js/router/index.ts` sets it on routes with `meta.requiresSelectedProgram`.

**Symptom: no program-scoped data appears, even though PostgreSQL has it.** That means `program_scope` was never subscribed. Check that `activeProgramIdRef` is set and that `program_user` has the user in this program: the `opened_program_id` CTE returns nothing otherwise.

**Symptom: the whole sync of an account stops, with `PSYNC_S2305`.** Its lookups returned more than 1000 rows. The comment of the CTEs in `sync-config.yaml` says what counts, and the log of the `powersync` service gives the rows of each lookup.

## Uploads

Client mutations are batched to `POST /api/powersync/upload`. `PowerSyncUploadRouter` dispatches each entry `type` to an `App\Actions\PowerSync\Apply{Entity}PowerSyncCrudAction`. To add a synced table, add a router entry and an applier (not a REST controller). Its query filters on its own `program_id`, never through a join: a child table gets the one of its parent from the `fill_program_id` trigger and a composite foreign key (migration `2026_12_28_192310`).

Each entry names the program it was made in (`program_id`, beside `data`): `writeTogether()` keeps it in the queue. It only words a refusal and files the answer, when the row that tells the program is gone: never read a right from it.

The entries of one action of staff share a `tx_id`, because the client writes them with `writeTogether()`. The server applies all of them or none (`ApplyPowerSyncTransactionAction`), and staff read one notice. Only whoever boarded stays, without the rest of the action. A departure that left stays too: `DeletedDepartures::prepare()` takes what no longer exists out of it (its trip, a boat, a guide), or gives it another route, with a warning. An applier needs no case for it. Each entry ends one of three ways:

- **Applied**, sometimes with `warnings`: accepted, but staff should know something, such as a guest who boarded with a cancelled booking. Add them to `App\PowerSync\UploadWarnings`. The client keeps a notice of them, like for a refusal. On a deletion, a warning means that the row stays: the notice says « Non supprimé ».
- **Rejected**, when retrying can never succeed (validation, authorization, constraint violation, PATCH on a missing row). The client drops the entry and keeps a notice of it on the device, with its name and reason, until staff dismiss it. The last refusal of a deletion replaces the reason of the one before. Word the reason with `__()`: staff read it.
- **Failed**, on any other exception (database down, deadlock, bug). The request returns a 5xx, and the client keeps its queue and sends the whole batch again. Staff see since when the queue is blocked.

`App\PowerSync\UploadJournal` keeps the answer to each change, by user, device (`client_id`) and number (`op_id`). A change sent again gets the same answer without reaching its applier, so an applier never guesses whether it saw the change before. A refused change stays whole in `refused_change`, to do it again by hand. The deletion of a program empties the text of its answers and its refused changes, which may name a guest: `ChangedProgram` tells the program of each change, and a trigger does the rest. `powersync:prune-journal` empties those whose program nobody knows, after 90 days. The logs only identify a change, since nothing deletes them: PHPStan refuses the rest. When a device can send something new, add it to the scenarios of `PowerSyncUploadReplayTest`.

Each request of the staff app, the exchanges of PowerSync included, names the owner of the local data (`X-Local-Data-Owner`). `EnsureLocalDataOwner` refuses the whole request with a 409 when the session belongs to someone else, who may have signed in from another tab: the queue stays on the device, and the client follows the new session.

Queue the emails to guests (`ShouldQueue`) in the transaction of the change they are about: the queue is a table (`jobs`), so a server that stops keeps both or neither. Those of an upload are queued with the answers of its follow-up (`FollowUpPowerSyncUploadBatchAction`): the journal keeps what is left to tell until then. An email with a link goes through a job that creates the token itself (`SendBookingEmailLinkAction`), so that the table never holds one in clear. An inline send turns a mail outage into a failed upload. An email that its guest must get even when the program is deleted meanwhile, such as a cancellation, uses `OutlivesItsBooking`.

## Telling staff

`useChangeAnnouncement()` is the only way to announce a change that the device saves: « Supprimé. » shows once the server accepted it, a sentence says before that it waits for the network, and the notice of a refusal takes its place. It knows the change by its number in the queue, which `writeLocally()` and `writeTogether()` return in a `SavedChange`. `useNotifyAsyncAction()` is for the pages that wait for an answer of the server. ESLint refuses the rest.

What the server never deletes because another row uses it is in `DELETION_RULES`, on the device too: a page says why in place of its button (`useDeletionBlocks()`), and `deleteUnused()` checks again at the click. Keep it like the appliers.

Staff never delete a boat or a guide, which a departure made offline may still name: they retire it (`retired_at`, `useRetirement()`), and the server applies the deletion of an older app as a retirement, with a warning. The selects offer a retired one only where it is already chosen (`isRetired`).

A row shows a change before the device has saved it, and the device may still take it back. A form follows its row with `useSavedValues()` or `useFollowedRow()`, and saves only `changesOf()`, which `applyChanges()` writes on the row, or a function that takes `FormChanges`: the other fields may be older than what another device changed. A dialog takes its row from `useEditedRow()`, not a copy. What a form locks, hides or closes because of its row reads `useSettledRow()`. A check before a write reads the row itself. An action that may create a row whose id is not its own, such as a departure, runs in `againOnceCreated()`: another tab may create it first.

## Runtime

- In dev, `deploy/config/powersync` is bind-mounted. After you edit the sync config, run `docker compose restart powersync`.
- In production, PowerSync is embedded in the app image (`Dockerfile`, `powersync_vendor` stage → `/opt/powersync`) and runs as the `powersync` compose service (`start -r unified`). Buckets are compacted daily at 03:00 by `powersync:compact`.
- Before you try the app in a browser, or simulate offline or a server error, read `docs/agents/offline-testing.md`: a script drives a real Chromium, and PowerSync does not start in Claude's built-in browser without help.

## Where to look

| Concern                    | File                                                     |
| -------------------------- | -------------------------------------------------------- |
| Local writes (`writeLocally()`, and `writeTogether()` for several of one action) | `resources/js/powersync/local-writes.ts` |
| Connector (client upload)  | `resources/js/services/powersync.connector.ts`           |
| Announcement of a change, and its answer | `resources/js/composables/useChangeAnnouncement.ts`, `resources/js/powersync/action-answers.ts` |
| Deletions that the device knows are refused | `resources/js/powersync/deletions.ts` |
| What a page shows when a list could not load | `resources/js/powersync/given-up-lists.ts` |
| Rows that another tab of a phone receives or writes | `resources/js/powersync/other-tabs.ts` |
| Which tab of a phone receives and sends for the others: the one on screen | `resources/js/powersync/sync-turn.ts` |
| The answer to a change, handled once even when two tabs sent it | `resources/js/powersync/upload-answers.ts` |
| Refused writes, warnings, blocked queue | `resources/js/powersync/upload-{notices,queue-block}.ts` |
| Upload controller          | `app/Http/Controllers/Api/PowerSyncUploadController.php` |
| Per-entity CRUD appliers   | `app/Actions/PowerSync/Apply*PowerSyncCrudAction.php`    |
| Synced columns             | `deploy/config/powersync/sync-config.yaml`               |
| Collection definitions     | `resources/js/powersync/*.collection.ts`                 |
| Client schema              | `resources/js/powersync/app.powersync-schema.ts`         |
| Compact command            | `app/Console/Commands/PowerSyncCompactCommand.php`       |

=== .ai/project rules ===

# Billet Bateau

Local-first, fully offline PWA for running boat-tour operations (programs, trips, voyages, bookings, check-in) over unstable networks. A Laravel API serves one caller: the Vue 3 + Quasar app in `resources/js`.

For now, every product is free, and trips run in the summer: price and payment work has a low priority.

## Running commands

PHP, Composer and npm run inside the `laravel.test` container. These instructions write commands bare: prefix each one with `docker compose exec -T laravel.test`. Git runs on the host.

Before every push, `composer check` must pass, along with the PHP tests your change affects. It runs Pint, PHPStan, typecheck, ESLint, knip (unused files and exports) and Vitest without changing a file, and its final table shows which one failed.

A pre-commit hook (`.githooks/pre-commit`) runs the typecheck and ESLint on what is committed, in 15 seconds, and refuses a commit that fails. Another one refuses a `Deploy:` line that git would not list. `composer setup` turns them on. Vitest and the PHP tests are yours to run before the commit: read their result first.

When another session has changes in the tree, they can fail these checks or hide a failure. `docs/agents/check-commit.sh`, run on the host, does the same checks and the PHP suite on a clean copy of the last commit, and remembers a success for a day.

To try the app by hand, run `php artisan db:seed --class=LocalDemoSeeder`: it adds a full trip leaving in 5 minutes, a trip in each other state (boarding, on the water, completed, cancelled), an overbooked one, two empty trips to book online (in 3 and 24 hours), and a template day to apply, « Journée d’essai ». A second program, « Essai Paris », has one trip in another time zone, to see what mixes two programs. The local database is disposable: `composer fresh` makes it again from the seeders, with this data, in a few seconds. `database/seeders/LocalDemoSeeder.php` holds the login. Sign in on `http://127.0.0.1/app/login`: `localhost` may hold someone else's session, with unsent data.

## Fix the class of bug, not the case

Before you fix a bug, name the class it belongs to: the cause that lets it happen, and the other places where it can. The closed tickets and the exceptions already in that code show it. Then choose the design that is **correct by construction**, where the whole class cannot happen: a constraint, a type, one place that decides, a fact recorded once.

Two signs say that the design is the cause:

- the fix adds an exception to an exception;
- the code guesses a fact that nobody recorded (« was this sent before? », « is this list loaded? »). Record the fact.

When that design is larger than the task, stop before you patch the case. Tell the user the class, the tickets it explains, the design, and the code it lets you delete. Meanwhile, a case that nobody reproduced waits for the design; one that blocks people now gets a local fix, named as such. An isolated slip only needs its own fix.

Two offline devices that really disagree need a business rule, which no design replaces: see `docs/adr/0001-seats-derived-from-manifest.md`.

## Breaking changes

Prefer clean breaking changes: change the API and its one caller together, without shims, aliases or dual paths.

The exception is **PowerSync upload payloads**. An offline device keeps its queued writes in the old shape across a deploy. When the device reconnects, the server rejects those writes (the full entry stays in `upload_journal.refused_change`) and the client drops them from its queue. Before you ship a change to an upload payload shape, drain every device's queue.

## Data ownership

Program and fleet data is shared by a program's staff. Authorize through program membership (`Program::userCanManage()`) and policies. A `user_id` column on these tables is audit metadata (who created the row), not a visibility filter, and that holds for Eloquent queries, PowerSync sync streams and Vue alike.

## Frontend

Build from Quasar components and rely on Quasar's default styling. Before writing a component, reuse one from `resources/js/components` (`ui`, `molecules`, `organisms`). Keep new components as small, reusable atoms or molecules.

## Commits

`<gitmoji> [scope] message`: a unicode emoji from gitmoji.dev, an optional scope, and a short "what" (no "why").

When a commit needs something at the deploy (a migration that runs before the new code, a restart, a setting, a check of the live data, a change of habit for staff), add a `Deploy: <what to do>` trailer next to the attribution line. `git log origin/main..origin/staging --reverse --format='%(trailers:key=Deploy,valueonly,separator=%x0A)' | grep .` lists what the next deploy needs.

Other agent sessions may be editing this same working tree. Commit your own files by explicit path (`git commit -- <paths>`), and leave the rest of the tree as you found it.

=== foundation rules ===

# Laravel Boost Guidelines

## Foundational Context

This application is a Laravel application running on PHP 8.6. Always use the APIs that match the installed major version of each package — do not assume a version.

Before relying on a package's API, confirm its installed version:
- PHP packages: run `composer show --direct` to list direct dependencies with versions, or `composer show <vendor/package>` for a single package.
- JS packages: check `package.json` for the installed versions.

## Skills Activation

This project has domain-specific skills available in `**/skills/**`. You MUST activate the relevant skill whenever you work in that domain — don't wait until you're stuck.

## Conventions

- You must follow all existing code conventions used in this application. When creating or editing a file, check sibling files for the correct structure, approach, and naming.
- Use descriptive names for variables and methods. For example, `isRegisteredForDiscounts`, not `discount()`.
- Check for existing components to reuse before writing a new one.

## Verification Scripts

- Do not create verification scripts or tinker when tests cover that functionality and prove they work. Unit and feature tests are more important.

## Application Structure & Architecture

- Stick to existing directory structure; don't create new base folders without approval.
- Do not change the application's dependencies without approval.

## Frontend Bundling

- If a frontend change doesn't show in the UI or you get a "Unable to locate file in Vite manifest" error, run `npm run build` or ask the user to run `npm run dev` or `composer run dev`.

## Documentation Files

- You must only create documentation files if explicitly requested by the user.

=== boost rules ===

# Laravel Boost

- Read the local database with the `database-query` tool of the `laravel-boost` MCP server.
- Before a change that depends on the API or the behaviour of a Laravel package, use its `search-docs` tool, unless the results are already in context. Send several short topics at once (`['rate limiting', 'routing']`), without the names of the packages.
- `php artisan tinker --execute '…'` runs PHP in the app: single quotes outside, double quotes inside. A test with factories proves more than a snippet.

=== php rules ===

# PHP

- Always use curly braces for control structures, even for single-line bodies.
- Use PHP 8 constructor property promotion: `public function __construct(public GitHub $github) { }`. Do not leave empty zero-parameter `__construct()` methods unless the constructor is private.
- Use explicit return type declarations and type hints for all method parameters: `function isAccessible(User $user, ?string $path = null): bool`
- Use TitleCase for Enum keys: `FavoritePerson`, `BestLake`, `Monthly`.
- Prefer PHPDoc blocks over inline comments. Only add inline comments for exceptionally complex logic.
- Use array shape type definitions in PHPDoc blocks.

=== deployments rules ===

# Deployment

Production runs from `deploy/compose.yaml` (server setup lives in `deploy/.env.example`) and its database is live. To change the schema, add a new migration with `php artisan make:migration`. Migrations that have already run in production stay as they are.

=== tests rules ===

# Test Enforcement

- Add or update tests for behavior and logic changes when a test provides meaningful regression coverage.
- Pure copy, styling, and layout-only changes do not require new or updated tests.
- When test coverage applies, run the affected tests and ensure they pass.
- Test the changed behavior and its important failure modes, but do not add tests beyond them.
- Read the `testing-best-practices` skill before writing tests.

=== laravel/core rules ===

# Do Things the Laravel Way

- Use `php artisan make:` commands to create new files (i.e. migrations, controllers, models, etc.). You can list available Artisan commands using `php artisan list` and check their parameters with `php artisan [command] --help`.
- If you're creating a generic PHP class, use `php artisan make:class`.
- Pass `--no-interaction` to all Artisan commands to ensure they work without user input. You should also pass the correct `--options` to ensure correct behavior.

### Model Creation

- When creating new models, create useful factories and seeders for them too. Ask the user if they need any other things, using `php artisan make:model --help` to check the available options.

## URL Generation

- When generating links to other pages, prefer named routes and the `route()` function.

## Testing

- When creating models for tests, use the factories for the models. Check if the factory has custom states that can be used before manually setting up the model.
- Faker: Use methods such as `$this->faker->word()` or `fake()->randomDigit()`. Follow existing conventions whether to use `$this->faker` or `fake()`.
- When creating tests, make use of `php artisan make:test [options] {name}` to create a feature test, and pass `--unit` to create a unit test. Most tests should be feature tests.

=== laravel/v13 rules ===

# Laravel 13

- Use `search-docs` for version-specific Laravel documentation and code examples before changes that depend on Laravel APIs or behavior.
- This project uses the streamlined Laravel 11+ structure: register middleware, exceptions, and routing in `bootstrap/app.php` and service providers in `bootstrap/providers.php`. There is no `app/Http/Kernel.php` or `app/Console/Kernel.php`, and commands in `app/Console/Commands/` auto-register.

## Database

- When modifying a column, the migration must include all of the attributes that were previously defined on the column. Otherwise, they will be dropped and lost.

- Laravel allows limiting eagerly loaded records natively, without external packages: `$query->latest()->limit(10);`.

### Models

- Casts can and likely should be set in a `casts()` method on a model rather than the `$casts` property. Follow existing conventions from other models.

=== laravel-octane/core rules ===

# Laravel Octane

This application uses Laravel Octane, a long-running PHP server. The application bootstraps once and handles many requests within the same process.

- Never store request-specific state in singletons or static properties, because it can leak across requests.
- Use `config('octane.server')` to detect the active driver (`swoole`, `roadrunner`, or `frankenphp`).
- Prefer scoped bindings (`$this->app->scoped()`) over singletons for per-request services.

When working on Octane-specific features (concurrency, shared tables, memory, driver configuration, testing), invoke `octane-development` for detailed rules.

=== wayfinder/core rules ===

# Laravel Wayfinder

Use Wayfinder to generate TypeScript functions for Laravel routes. Import from `@/actions/` (controllers) or `@/routes/` (named routes).

=== pint/core rules ===

# Laravel Pint Code Formatter

- If you have modified any PHP files, you must run `vendor/bin/pint --dirty --format agent` before finalizing changes to ensure your code matches the project's expected style.
- Do not run `vendor/bin/pint --test --format agent`, simply run `vendor/bin/pint --format agent` to fix any formatting issues.

=== phpunit/core rules ===

# PHPUnit

- This project uses PHPUnit. Create tests with `php artisan make:test --phpunit {name}`.
- Do not include the test suite directory in `{name}`. Use `SomeFeatureTest`, not `Feature/SomeFeatureTest`.
- Read the `testing-best-practices` skill for guidance on coverage, naming, structure, dependency isolation, and review.

## Running Tests

- Run the narrowest set of tests that covers the change: `vendor/bin/phpunit --compact --details-limit 2000 <files>`, or `--filter=testName`. It prints the failures only.
- Rerun a test after each change to it.

</laravel-boost-guidelines>

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues in `marcag3/billet-bateau`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

See `docs/agents/domain.md`.
