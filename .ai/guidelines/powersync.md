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
