<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\PowerSyncUploadEntryResultData;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Voyage;
use App\PowerSync\ChangedProgram;
use App\PowerSync\DeletedDepartures;
use App\PowerSync\DeletedPrograms;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\PowerSyncCrudType;
use App\PowerSync\PowerSyncUploadRouter;
use App\PowerSync\UploadChange;
use App\PowerSync\UploadFollowUp;
use App\PowerSync\UploadJournal;
use App\PowerSync\UploadOutcome;
use App\PowerSync\UploadWarnings;
use App\Support\Bookings\BookingLock;
use App\Support\Voyages\VoyageAlias;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Lorisleiva\Actions\Concerns\AsAction;
use Spatie\LaravelData\Exceptions\CannotCastDate;
use Throwable;

/**
 * Applies the changes that staff made in one action: all of them, or none when one is refused. They then get the same
 * reasons, which the app shows as one notice.
 *
 * Someone who boarded never disappears: refused with the rest, their boarding is applied alone.
 */
final class ApplyPowerSyncTransactionAction
{
    use AsAction;

    public function __construct(
        private readonly PowerSyncUploadRouter $router,
        private readonly ModifiedBookings $modifiedBookings,
        private readonly UploadWarnings $uploadWarnings,
    ) {}

    /**
     * @param  non-empty-list<UploadChange>  $changes
     * @param  list<mixed>  $crud  The whole upload: what follows may take back what is applied here.
     * @return list<UploadOutcome>
     *
     * @throws Throwable for a failure that is not a refusal: nothing is applied, and the device sends it again
     */
    public function handle(array $changes, string $userId, array $crud, DeletedDepartures $deletedDepartures): array
    {
        return DB::transaction(function () use ($changes, $userId, $crud, $deletedDepartures): array {
            $outcomes = [];
            $newChanges = [];
            $programId = ChangedProgram::idOf($changes);

            foreach ($changes as $change) {
                if ($change->entry === null || $change->key === null || UploadJournal::claim($change->key, $change->entry, $change->transactionId(), $programId)) {
                    $newChanges[] = $change;

                    continue;
                }

                $known = UploadJournal::find($change->key);
                $this->modifiedBookings->continueFrom($known->followUp->before ?? []);
                $outcomes[$change->position] = $known;
            }

            $newOutcomes = $this->applyNew($newChanges, $programId, $userId, $crud, $deletedDepartures);
            UploadJournal::recordAction($newOutcomes, $programId, $userId);
            $outcomes += $newOutcomes;
            ksort($outcomes);

            return array_map(static fn (UploadOutcome $outcome): UploadOutcome => $outcome->inProgram($programId), array_values($outcomes));
        });
    }

    /**
     * In a transaction of its own, inside the one that keeps the answers: a refusal undoes what the changes did, and stays
     * in the journal.
     *
     * @param  list<UploadChange>  $changes
     * @param  list<mixed>  $crud
     * @return array<int, UploadOutcome> By position.
     */
    private function applyNew(array $changes, ?string $programId, string $userId, array $crud, DeletedDepartures $deletedDepartures): array
    {
        $apply = fn (UploadChange $change): UploadOutcome => $this->apply($change, $userId, $crud, $deletedDepartures);

        try {
            return $this->attempt(function () use ($changes, $apply): array {
                $this->lockTrips($changes);

                return $this->byPosition($changes, $apply);
            });
        } catch (Throwable $exception) {
            $refusal = $this->refusal($exception) ?? throw $exception;
            $missingProgramIds = $this->missingProgramIds($changes, $programId);
            $isProgramDeleted = DeletedPrograms::includeAny($missingProgramIds);
            $errors = $this->missingProgramRefusal($changes, $missingProgramIds, $isProgramDeleted) ?? $refusal;
        }

        foreach ($changes as $change) {
            $deletedDepartures->rememberRefusedCreation($change->position);
        }

        $kept = $this->keepWhoeverBoarded($changes, $crud, $apply);

        if ($kept !== []) {
            $errors['on_board'] = array_values(array_unique([
                trans_choice(
                    'The guest checked in with this action stays on the manifest.|The :count guests checked in with this action stay on the manifest.',
                    count($kept),
                ),
                ...array_merge(...array_map(static fn (UploadOutcome $outcome): array => $outcome->result->warnings ?? [], array_values($kept))),
            ]));
        }

        return $this->byPosition($changes, fn (UploadChange $change): UploadOutcome => isset($kept[$change->position])
            // Told once, with the refusal.
            ? new UploadOutcome($this->applied($change), $kept[$change->position]->followUp, $change->key)
            : new UploadOutcome(
                $this->reject($change, $userId, $errors),
                key: $change->key,
                // The deletion is over: nothing would empty it.
                refusedChange: $isProgramDeleted ? null : $change->payload,
            ));
    }

    /**
     * The reason of changes for a program that is not on the server: whatever else they lack is only a consequence. Those
     * that an app not updated yet made may not name it, and keep their own reason.
     *
     * @param  list<UploadChange>  $changes
     * @param  list<string>  $missing  Of {@see self::missingProgramIds()}.
     * @return array<string, list<string>>|null Null when their own refusal tells, such as the one of the program that they create.
     */
    private function missingProgramRefusal(array $changes, array $missing, bool $isDeleted): ?array
    {
        if ($isDeleted) {
            return ['program' => [__('This program was deleted. This change could not be saved.')]];
        }

        $created = array_filter($changes, static fn (UploadChange $change): bool => $change->creates(PowerSyncCrudType::Programs));

        // Refused at its creation, which has its own notice, or deleted before the server kept a record of it.
        return $created === [] && $missing !== []
            ? ['program' => [__('This program is not saved on the server, so this change could not be saved either.')]]
            : null;
    }

    /**
     * @param  list<UploadChange>  $changes
     * @param  ?string  $programId  Of the action: see {@see ChangedProgram}.
     * @return list<string> Their program when it is not on the server. The one that the server found counts first: a device
     *                      may name another one. It may have been deleted since.
     */
    private function missingProgramIds(array $changes, ?string $programId): array
    {
        $ids = $programId !== null ? [$programId] : array_values(array_filter(array_map(static fn (UploadChange $change): ?string => $change->namedProgramId(), $changes)));

        return array_values(array_diff($ids, Program::query()->whereKey($ids)->pluck('id')->all()));
    }

    /**
     * Applies the boardings of a refused action one by one, without what they came with: their booking may not exist, and
     * the departure is created again if they need it. Not those that the device takes back further in the upload.
     *
     * @param  list<UploadChange>  $changes
     * @param  list<mixed>  $crud
     * @param  callable(UploadChange): UploadOutcome  $apply
     * @return array<int, UploadOutcome> By position.
     */
    private function keepWhoeverBoarded(array $changes, array $crud, callable $apply): array
    {
        $kept = [];

        // Alone, the boarding itself is what was refused.
        foreach (count($changes) === 1 ? [] : $changes as $change) {
            if (! $change->creates(PowerSyncCrudType::Passengers) || $this->isRowDeletedLater($change, $crud)) {
                continue;
            }

            try {
                $kept[$change->position] = $this->attempt(static fn (): UploadOutcome => $apply($change));
            } catch (Throwable $exception) {
                $this->refusal($exception) ?? throw $exception;
            }
        }

        return $kept;
    }

    /**
     * Whatever the work wrote or noted is undone when it throws.
     *
     * @template T
     *
     * @param  callable(): T  $work
     * @return T
     */
    private function attempt(callable $work): mixed
    {
        $remembered = $this->modifiedBookings->remembered();

        try {
            return DB::transaction(static fn (): mixed => $work());
        } catch (Throwable $exception) {
            $this->modifiedBookings->backTo($remembered);
            $this->uploadWarnings->discard();

            throw $exception;
        }
    }

    /**
     * Whatever another device does to these trips, such as deleting their departure, comes before all that the changes read,
     * or after them. An action may reach several trips: taken in order, two actions cannot wait for each other.
     *
     * @param  list<UploadChange>  $changes
     */
    private function lockTrips(array $changes): void
    {
        $entries = array_filter(array_column($changes, 'entry'));
        $idsOf = static fn (PowerSyncCrudType $type): array => array_column(
            array_filter($entries, static fn (PowerSyncCrudEntryData $entry): bool => $entry->type === $type),
            'id',
        );
        $named = static fn (string $column): array => array_filter(
            array_map(static fn (PowerSyncCrudEntryData $entry): mixed => $entry->data[$column] ?? null, $entries),
            is_string(...),
        );

        $voyageIds = [
            ...$idsOf(PowerSyncCrudType::Voyages),
            ...$named('voyage_id'),
            ...Passenger::query()->whereKey($idsOf(PowerSyncCrudType::Passengers))->pluck('voyage_id'),
        ];
        $bookingIds = [
            ...$idsOf(PowerSyncCrudType::Bookings),
            ...$named('booking_id'),
            ...BookingTicket::query()->whereKey($idsOf(PowerSyncCrudType::BookingTickets))->pluck('booking_id'),
        ];

        BookingLock::trips(
            ...$idsOf(PowerSyncCrudType::Trips),
            ...array_values($named('trip_id')),
            // A deleted departure may come back.
            ...Voyage::withTrashed()->whereKey(array_map(VoyageAlias::voyageId(...), $voyageIds))->pluck('trip_id'),
            ...Booking::withTrashed()->whereKey($bookingIds)->pluck('trip_id'),
        );
    }

    /**
     * @param  list<mixed>  $crud
     */
    private function apply(UploadChange $change, string $userId, array $crud, DeletedDepartures $deletedDepartures): UploadOutcome
    {
        $entry = $change->entry ?? throw $change->invalidity;

        try {
            $this->attempt(function () use ($change, $entry, $userId, $deletedDepartures): void {
                $prepared = $deletedDepartures->prepare($change->position, $entry);

                if ($prepared === null) {
                    Log::info('PowerSync upload entry skipped: its departure or what it adds was deleted, or its departure stays for other people.', $change->identifiers($userId));
                } else {
                    $this->router->apply($prepared, $userId);
                }
            });
        } catch (ModelNotFoundException $exception) {
            if (! $this->isRowDeletedLater($change, $crud)) {
                throw $exception;
            }

            Log::info('PowerSync upload entry skipped: the row was deleted, and the same batch deletes it too.', $change->identifiers($userId));

            return new UploadOutcome($this->applied($change), key: $change->key);
        }

        $warnings = $this->uploadWarnings->pull();

        // The device takes the row back itself, such as a check-in it undid: nothing is left to check.
        if ($this->isRowDeletedLater($change, $crud)) {
            $warnings = [];
        }

        if ($warnings !== []) {
            Log::info('PowerSync upload entry applied with a warning.', $change->identifiers($userId));
        }

        return new UploadOutcome(
            $this->applied($change, $warnings),
            UploadFollowUp::pull($this->modifiedBookings, $this->uploadWarnings),
            $change->key,
        );
    }

    /**
     * @param  list<UploadChange>  $changes
     * @param  callable(UploadChange): UploadOutcome  $outcome
     * @return array<int, UploadOutcome>
     */
    private function byPosition(array $changes, callable $outcome): array
    {
        return array_combine(array_column($changes, 'position'), array_map($outcome, $changes));
    }

    /**
     * @param  list<mixed>  $crud
     */
    private function isRowDeletedLater(UploadChange $change, array $crud): bool
    {
        return array_any(array_slice($crud, $change->position + 1), static fn (mixed $later): bool => is_array($later)
            && ($later['op'] ?? null) === PowerSyncCrudEntryData::OP_DELETE
            && ($later['type'] ?? null) === $change->entry?->type->value
            && ($later['id'] ?? null) === $change->entry->id);
    }

    /**
     * @param  list<string>  $warnings
     */
    private function applied(UploadChange $change, array $warnings = []): PowerSyncUploadEntryResultData
    {
        return PowerSyncUploadEntryResultData::applied(
            id: $change->text('id'),
            type: $change->text('type'),
            op: $change->text('op'),
            warnings: $warnings,
        );
    }

    /**
     * The client then discards the change: the journal keeps it whole, and the log says where.
     *
     * @param  array<string, list<string>>  $errors
     */
    private function reject(UploadChange $change, string $userId, array $errors): PowerSyncUploadEntryResultData
    {
        Log::warning('PowerSync upload entry rejected.', $change->identifiers($userId));

        return PowerSyncUploadEntryResultData::rejected(
            id: $change->text('id'),
            type: $change->text('type') ?: null,
            op: $change->text('op') ?: null,
            errors: $errors,
        );
    }

    /**
     * Why the changes can never be applied, in the words of staff. Null for a failure that may pass.
     *
     * @return array<string, list<string>>|null
     */
    private function refusal(Throwable $exception): ?array
    {
        if ($exception instanceof QueryException && $this->isRefusedByDatabase($exception)) {
            report($exception);

            return ['error' => [__('This change could not be saved.')]];
        }

        return match (true) {
            $exception instanceof ValidationException => $exception->errors(),
            $exception instanceof AuthorizationException => ['authorization' => [__('This action is unauthorized.')]],
            $exception instanceof ModelNotFoundException => ['row' => [__('This item was not found on the server. It may have been deleted.')]],
            // The `date` rule accepts more formats than the cast, which only takes the one of `config/data.php`.
            $exception instanceof CannotCastDate => ['date' => [__('A date in this change is not valid.')]],
            default => null,
        };
    }

    /**
     * SQLSTATE classes 22 (invalid data) and 23 (constraint violation): retrying gives the same result.
     */
    private function isRefusedByDatabase(QueryException $exception): bool
    {
        return in_array(substr((string) $exception->getCode(), 0, 2), ['22', '23'], true);
    }
}
