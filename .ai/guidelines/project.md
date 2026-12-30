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
