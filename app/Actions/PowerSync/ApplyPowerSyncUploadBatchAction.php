<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\PowerSyncUploadBatchResultData;
use App\Data\PowerSync\PowerSyncUploadEntryResultData;
use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Models\Voyage;
use App\PowerSync\DeletedDepartures;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\PowerSyncCrudType;
use App\PowerSync\PowerSyncUploadRouter;
use App\PowerSync\UploadFollowUp;
use App\PowerSync\UploadJournal;
use App\PowerSync\UploadOutcome;
use App\PowerSync\UploadWarnings;
use App\Support\Voyages\VoyageAlias;
use Closure;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\QueryException;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Lorisleiva\Actions\Concerns\AsAction;
use Spatie\LaravelData\Exceptions\CannotCastDate;
use Throwable;

/**
 * @phpstan-import-type Key from UploadJournal
 */
final class ApplyPowerSyncUploadBatchAction
{
    use AsAction;

    /** What a change of a departure may hold besides its status and its times. */
    private const array OTHER_VOYAGE_COLUMNS = ['program_id', 'trip_id', 'water_route_id', 'scheduled_departure_at', 'cancellation_reason'];

    public function __construct(
        private readonly PowerSyncUploadRouter $router,
        private readonly ModifiedBookings $modifiedBookings,
        private readonly UploadWarnings $uploadWarnings,
        private readonly FollowUpPowerSyncUploadBatchAction $followUp,
    ) {}

    /**
     * Only a write that can never succeed is rejected, because the client then drops it. Any other
     * failure (database down, deadlock, ...) escapes as a 5xx, so the client keeps its queue and
     * sends the whole batch again. {@see UploadJournal} then gives the answers of the entries that were
     * received before, without applying them again.
     *
     * @param  array<string, mixed>  $payload
     */
    public function handle(array $payload, string $userId): PowerSyncUploadBatchResultData
    {
        $crud = is_array($payload['crud'] ?? null) ? array_values($payload['crud']) : [];
        $journal = UploadJournal::of($userId, $payload['client_id'] ?? null);
        $deletedDepartures = new DeletedDepartures($crud, $userId, $this->uploadWarnings, $this->router);
        $outcomes = [];
        $this->modifiedBookings->startBatch();

        try {
            foreach ($crud as $position => $entryPayload) {
                $outcomes[] = $this->applyEntry(
                    $entryPayload,
                    $userId,
                    $journal,
                    array_slice($crud, $position + 1),
                    static fn (PowerSyncCrudEntryData $entry): bool => $deletedDepartures->isIgnored($position, $entry),
                );
            }
        } catch (Throwable $exception) {
            // The batch may stay blocked for long: the guests of what is applied are told now.
            rescue(fn () => $this->followUp->handle($outcomes, $crud));

            throw $exception;
        }

        return PowerSyncUploadBatchResultData::fromResults($this->followUp->handle($outcomes, $crud));
    }

    /**
     * An entry that is not even one, or whose table is unknown, is refused without a trace: it changes nothing.
     *
     * @param  list<mixed>  $laterEntries
     * @param  Closure(PowerSyncCrudEntryData): bool  $isIgnored
     */
    private function applyEntry(mixed $entryPayload, string $userId, ?UploadJournal $journal, array $laterEntries, Closure $isIgnored): UploadOutcome
    {
        if (! is_array($entryPayload)) {
            return new UploadOutcome($this->reject(
                entryPayload: $entryPayload,
                userId: $userId,
                id: '',
                type: null,
                op: null,
                errors: ['crud' => [__('Each upload entry must be an object.')]],
            ));
        }

        try {
            $entry = PowerSyncCrudEntryData::validateAndCreate($entryPayload);
        } catch (ValidationException $exception) {
            return new UploadOutcome($this->reject(
                entryPayload: $entryPayload,
                userId: $userId,
                id: $this->rawString($entryPayload, 'id') ?? '',
                type: $this->rawString($entryPayload, 'type'),
                op: $this->rawString($entryPayload, 'op'),
                errors: $exception->errors(),
            ));
        }

        $key = $journal?->key($entryPayload);

        return DB::transaction(function () use ($entry, $entryPayload, $userId, $key, $laterEntries, $isIgnored): UploadOutcome {
            if ($key !== null && ! UploadJournal::claim($key, $entry, $entryPayload['tx_id'] ?? null)) {
                $known = UploadJournal::find($key);
                $this->modifiedBookings->continueFrom($known->followUp->before ?? []);

                return $known;
            }

            // Left by an entry that was refused.
            $this->modifiedBookings->discard();
            $this->uploadWarnings->discard();

            $outcome = $this->applyNewEntry($entry, $entryPayload, $userId, $key, $laterEntries, $isIgnored);
            UploadJournal::record($outcome);

            return $outcome;
        });
    }

    /**
     * In a transaction of its own, inside the one that keeps the answer: a refusal undoes what the entry did, and stays
     * in the journal.
     *
     * @param  array<string, mixed>  $entryPayload
     * @param  Key|null  $key
     * @param  list<mixed>  $laterEntries
     * @param  Closure(PowerSyncCrudEntryData): bool  $isIgnored
     */
    private function applyNewEntry(
        PowerSyncCrudEntryData $entry,
        array $entryPayload,
        string $userId,
        ?array $key,
        array $laterEntries,
        Closure $isIgnored,
    ): UploadOutcome {
        try {
            DB::transaction(function () use ($entry, $userId, $entryPayload, $isIgnored): void {
                if ($isIgnored($entry)) {
                    Log::info('PowerSync upload entry skipped: its departure was deleted, or stays for other people.', [
                        'user_id' => $userId,
                        'entry' => $entryPayload,
                    ]);
                } else {
                    $this->router->apply($entry, $userId);
                }
            });
        } catch (ValidationException|AuthorizationException|ModelNotFoundException|QueryException|CannotCastDate $exception) {
            if ($exception instanceof QueryException && ! $this->isRefusedByDatabase($exception)) {
                throw $exception;
            }

            if ($exception instanceof ModelNotFoundException && $this->isRowDeletedLater($entry, $laterEntries)) {
                Log::info('PowerSync upload patch skipped: another device deleted the row, and the same batch does too.', [
                    'user_id' => $userId,
                    'entry' => $entryPayload,
                ]);

                return new UploadOutcome($this->applied($entry), key: $key);
            }

            return new UploadOutcome($this->reject(
                entryPayload: $entryPayload,
                userId: $userId,
                id: $entry->id,
                type: $entry->type->value,
                op: $entry->op,
                errors: $this->withLostChanges(
                    $this->errorsFromException($exception),
                    $exception instanceof ValidationException ? $this->columnsLostWithTime($entry, $laterEntries) : [],
                ),
            ), key: $key);
        }

        $warnings = $this->uploadWarnings->pull();

        // The device takes the row back itself, such as a check-in it undid: nothing is left to check.
        if ($this->isRowDeletedLater($entry, $laterEntries)) {
            $warnings = [];
        }

        if ($warnings !== []) {
            Log::info('PowerSync upload entry applied with a warning.', [
                'user_id' => $userId,
                'warnings' => $warnings,
                'entry' => $entryPayload,
            ]);
        }

        return new UploadOutcome(
            $this->applied($entry, $warnings),
            UploadFollowUp::pull($this->modifiedBookings, $this->uploadWarnings),
            $key,
        );
    }

    /**
     * @param  list<string>  $warnings
     */
    private function applied(PowerSyncCrudEntryData $entry, array $warnings = []): PowerSyncUploadEntryResultData
    {
        return PowerSyncUploadEntryResultData::applied(
            id: $entry->id,
            type: $entry->type->value,
            op: $entry->op,
            warnings: $warnings,
        );
    }

    /**
     * @param  array<array-key, mixed>  $laterEntries
     */
    private function isRowDeletedLater(PowerSyncCrudEntryData $entry, array $laterEntries): bool
    {
        return array_any($laterEntries, static fn (mixed $later): bool => is_array($later)
            && ($later['op'] ?? null) === PowerSyncCrudEntryData::OP_DELETE
            && ($later['type'] ?? null) === $entry->type->value
            && ($later['id'] ?? null) === $entry->id);
    }

    /**
     * The other columns of a refused change of time, such as the route, whose new value is nowhere: neither on the
     * departure, where another device may have put it too, nor replaced further in the batch.
     *
     * @param  array<array-key, mixed>  $laterEntries
     * @return list<string>
     */
    private function columnsLostWithTime(PowerSyncCrudEntryData $entry, array $laterEntries): array
    {
        $data = $entry->data ?? [];

        if (
            $entry->type !== PowerSyncCrudType::Voyages
            || $entry->op !== PowerSyncCrudEntryData::OP_PATCH
            || ! Arr::hasAny($data, ['started_at', 'arrived_at'])
        ) {
            return [];
        }

        $others = Arr::only($data, self::OTHER_VOYAGE_COLUMNS);

        foreach ($laterEntries as $later) {
            if (
                is_array($later)
                && ($later['type'] ?? null) === $entry->type->value
                && ($later['id'] ?? null) === $entry->id
                && is_array($later['data'] ?? null)
            ) {
                $others = array_diff_key($others, $later['data']);
            }
        }

        if ($others === []) {
            return [];
        }

        try {
            $change = VoyagePatchData::validateAndCreate($others)->toArray();
        } catch (ValidationException|CannotCastDate) {
            return array_keys($others);
        }

        $voyage = Voyage::query()->whereKey(VoyageAlias::resolve($entry)->id)->first();

        return $voyage === null ? array_keys($others) : array_keys($voyage->fill($change)->getDirty());
    }

    /**
     * A refusal about the state of the departure says nothing of the other changes that staff saved with it.
     *
     * @param  array<string, list<string>>  $errors
     * @param  list<string>  $lostColumns
     * @return array<string, list<string>>
     */
    private function withLostChanges(array $errors, array $lostColumns): array
    {
        $names = Arr::only([
            'trip_id' => __('trip'),
            'water_route_id' => __('route'),
            'scheduled_departure_at' => __('planned departure'),
            'cancellation_reason' => __('cancellation reason'),
        ], $lostColumns);

        if ($names !== [] && isset($errors['voyage'])) {
            $errors['voyage'][] = __('The other changes made at the same time were not saved either: :changes. Make them again if needed.', [
                'changes' => implode(', ', $names),
            ]);
        }

        return $errors;
    }

    /**
     * Log the full rejected entry so a dropped offline write can be recovered by hand,
     * since the client discards the entry from its queue once the batch completes.
     *
     * @param  array<string, list<string>>  $errors
     */
    private function reject(
        mixed $entryPayload,
        string $userId,
        string $id,
        ?string $type,
        ?string $op,
        array $errors,
    ): PowerSyncUploadEntryResultData {
        Log::warning('PowerSync upload entry rejected.', [
            'user_id' => $userId,
            'errors' => $errors,
            'entry' => $entryPayload,
        ]);

        return PowerSyncUploadEntryResultData::rejected(
            id: $id,
            type: $type,
            op: $op,
            errors: $errors,
        );
    }

    /**
     * @return array<string, list<string>>
     */
    private function errorsFromException(
        ValidationException|AuthorizationException|ModelNotFoundException|QueryException|CannotCastDate $exception,
    ): array {
        if ($exception instanceof ValidationException) {
            return $exception->errors();
        }

        if ($exception instanceof AuthorizationException) {
            return [
                'authorization' => [__('This action is unauthorized.')],
            ];
        }

        if ($exception instanceof ModelNotFoundException) {
            return [
                'row' => [__('This item was not found on the server. It may have been deleted.')],
            ];
        }

        // The `date` rule accepts more formats than the cast, which only takes the one of `config/data.php`.
        if ($exception instanceof CannotCastDate) {
            return [
                'date' => [__('A date in this change is not in the expected format.')],
            ];
        }

        report($exception);

        return [
            'error' => [__('This change could not be saved.')],
        ];
    }

    /**
     * SQLSTATE classes 22 (invalid data) and 23 (constraint violation): retrying gives the same result.
     */
    private function isRefusedByDatabase(QueryException $exception): bool
    {
        return in_array(substr((string) $exception->getCode(), 0, 2), ['22', '23'], true);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function rawString(array $payload, string $key): ?string
    {
        $value = $payload[$key] ?? null;

        if (! is_string($value)) {
            return null;
        }

        return $value;
    }
}
