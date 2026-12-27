<?php

namespace App\Actions\PowerSync;

use App\Actions\SendBookingCancelledByStaffNotificationAction;
use App\Actions\SendBookingModifiedNotificationAction;
use App\Actions\SendTripCancellationNotificationAction;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\PowerSyncUploadBatchResultData;
use App\Data\PowerSync\PowerSyncUploadEntryResultData;
use App\Data\PowerSync\PowerSyncUploadEntryStatus;
use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Voyage;
use App\PowerSync\DeletedRows;
use App\PowerSync\DepartureReplay;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\PowerSyncCrudType;
use App\PowerSync\PowerSyncUploadRouter;
use App\PowerSync\UnsentEmailWarnings;
use App\PowerSync\UploadWarnings;
use App\Support\ProgramTimezone;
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

final class ApplyPowerSyncUploadBatchAction
{
    use AsAction;

    /** What a change of a departure may hold besides its status and its times. */
    private const array OTHER_VOYAGE_COLUMNS = ['program_id', 'trip_id', 'water_route_id', 'scheduled_departure_at', 'cancellation_reason'];

    public function __construct(
        private readonly PowerSyncUploadRouter $router,
        private readonly ModifiedBookings $modifiedBookings,
        private readonly UploadWarnings $uploadWarnings,
    ) {}

    /**
     * Only a write that can never succeed is rejected, because the client then drops it. Any other
     * failure (database down, deadlock, ...) escapes as a 5xx, so the client keeps its queue and
     * retries the whole batch; entries that were already applied are safe to replay.
     *
     * @param  array<string, mixed>  $payload
     */
    public function handle(array $payload, string $userId): PowerSyncUploadBatchResultData
    {
        $crud = $payload['crud'] ?? null;

        if (! is_array($crud)) {
            return PowerSyncUploadBatchResultData::fromResults([]);
        }

        $unsentEmails = new UnsentEmailWarnings;

        try {
            $results = $this->applyEntries($crud, $userId, $unsentEmails);
        } finally {
            $this->notifyModifiedBookings();
        }

        return PowerSyncUploadBatchResultData::fromResults($unsentEmails->addTo($results, $crud));
    }

    /**
     * @param  array<array-key, mixed>  $crud
     * @return list<PowerSyncUploadEntryResultData>
     */
    private function applyEntries(array $crud, string $userId, UnsentEmailWarnings $unsentEmails): array
    {
        $results = [];
        $positionsByCancelledBooking = [];
        $crud = array_values($crud);
        $departureReplay = new DepartureReplay($crud, $userId, $this->uploadWarnings);

        foreach ($crud as $position => $entryPayload) {
            if (! is_array($entryPayload)) {
                $results[] = $this->reject(
                    entryPayload: $entryPayload,
                    userId: $userId,
                    id: '',
                    type: null,
                    op: null,
                    errors: ['crud' => [__('Each upload entry must be an object.')]],
                );

                continue;
            }

            $results[] = $this->applyEntry(
                $entryPayload,
                $userId,
                $results,
                array_slice($crud, $position + 1),
                static fn (PowerSyncCrudEntryData $entry): bool => $departureReplay->isIgnored($position, $entry),
            );

            if ($results[$position]->status === PowerSyncUploadEntryStatus::Applied) {
                foreach ($this->uploadWarnings->pullCancelledWithTrip() as $bookingId) {
                    $positionsByCancelledBooking[$bookingId] ??= $position;
                }

                $unsentEmails->collect($position, $this->uploadWarnings);
            }
        }

        foreach ($positionsByCancelledBooking as $bookingId => $position) {
            $warning = $this->cancelledWithTripWarning($bookingId);

            if ($warning !== null) {
                $results[$position] = $results[$position]->withWarning($warning);
            }
        }

        return $results;
    }

    /**
     * Null when nothing is left to say: the booking is no longer cancelled with its trip, or all of its
     * guests boarded and the warning of each passenger says it.
     */
    private function cancelledWithTripWarning(string $bookingId): ?string
    {
        $booking = Booking::onlyTrashed()
            ->whereKey($bookingId)
            ->with(['program', 'trip'])
            ->withCount('bookingTickets')
            ->withPeopleCount()
            ->first();

        if (
            $booking?->trip === null
            || ! $booking->isCancelledWithTrip()
            || ($booking->people_count > 0 && $booking->people_count >= $booking->booking_tickets_count)
        ) {
            return null;
        }

        Log::info('PowerSync upload booking cancelled with its trip.', [
            'booking_id' => $bookingId,
            'voyage_id' => $booking->cancelled_by_voyage_id,
        ]);

        return __('Let :name know: the :time trip had been cancelled, and this booking with it.', [
            'name' => $booking->contact_name,
            'time' => ProgramTimezone::formatTime($booking->trip->scheduled_departure_at, app()->getLocale(), $booking->program),
        ]);
    }

    /**
     * Also runs when an entry fails: once replayed, the entries already applied change nothing and
     * would announce nothing. For the same reason, an email that cannot be queued is only reported.
     */
    private function notifyModifiedBookings(): void
    {
        foreach ($this->modifiedBookings->pull() as $bookingId => ['before' => $before, 'isOnlyRescheduled' => $isOnlyRescheduled]) {
            rescue(static fn () => $isOnlyRescheduled
                ? SendBookingModifiedNotificationAction::make()->handleRescheduled($bookingId, $before)
                : SendBookingModifiedNotificationAction::run($bookingId, $before));
        }

        foreach ($this->modifiedBookings->pullCancelledByStaff() as $bookingId) {
            rescue(static fn () => SendBookingCancelledByStaffNotificationAction::run($bookingId));
        }

        foreach ($this->modifiedBookings->pullCancelledWithTrip() as $bookingId) {
            rescue(static function () use ($bookingId): void {
                $booking = Booking::onlyTrashed()->whereKey($bookingId)->first();

                // The device may have moved the booking or cancelled it on its own since.
                if ($booking?->isCancelledWithTrip()) {
                    SendTripCancellationNotificationAction::run($booking);
                }
            });
        }
    }

    /**
     * @param  array<string, mixed>  $entryPayload
     * @param  list<PowerSyncUploadEntryResultData>  $earlierResults
     * @param  array<array-key, mixed>  $laterEntries
     * @param  Closure(PowerSyncCrudEntryData): bool  $isIgnored
     */
    private function applyEntry(array $entryPayload, string $userId, array $earlierResults, array $laterEntries, Closure $isIgnored): PowerSyncUploadEntryResultData
    {
        $rawId = $this->rawString($entryPayload, 'id') ?? '';
        $rawType = $this->rawString($entryPayload, 'type');
        $rawOp = $this->rawString($entryPayload, 'op');

        try {
            $entry = PowerSyncCrudEntryData::validateAndCreate($entryPayload);
        } catch (ValidationException $exception) {
            return $this->reject(
                entryPayload: $entryPayload,
                userId: $userId,
                id: $rawId,
                type: $rawType,
                op: $rawOp,
                errors: $exception->errors(),
            );
        }

        try {
            $warnings = DB::transaction(function () use ($entry, $userId, $entryPayload, $isIgnored): array {
                // Left by an entry that was refused.
                $this->uploadWarnings->pull();
                $this->uploadWarnings->pullCancelledWithTrip();
                $this->uploadWarnings->pullAnnouncedReschedules();
                $this->uploadWarnings->pullAnnouncedCancellations();

                if ($isIgnored($entry)) {
                    Log::info('PowerSync upload entry skipped: its departure was deleted, or stays for other people.', [
                        'user_id' => $userId,
                        'entry' => $entryPayload,
                    ]);
                } else {
                    $this->router->apply($entry, $userId);
                }

                return $this->uploadWarnings->pull();
            });
        } catch (ValidationException|AuthorizationException|ModelNotFoundException|QueryException|CannotCastDate $exception) {
            if ($exception instanceof QueryException && ! $this->isRefusedByDatabase($exception)) {
                throw $exception;
            }

            if ($exception instanceof ModelNotFoundException && $this->isDeletedLater($entry, $laterEntries)) {
                Log::info('PowerSync upload patch skipped: the same batch deletes the row.', [
                    'user_id' => $userId,
                    'entry' => $entryPayload,
                ]);

                return PowerSyncUploadEntryResultData::applied(
                    id: $entry->id,
                    type: $entry->type->value,
                    op: $entry->op,
                );
            }

            if ($exception instanceof ModelNotFoundException && $this->isCreationIgnored($entry, $earlierResults)) {
                Log::info('PowerSync upload patch skipped: the row was created by the same batch, then deleted.', [
                    'user_id' => $userId,
                    'entry' => $entryPayload,
                ]);

                return PowerSyncUploadEntryResultData::applied(
                    id: $entry->id,
                    type: $entry->type->value,
                    op: $entry->op,
                );
            }

            $lostColumns = $exception instanceof ValidationException ? $this->columnsLostWithTime($entry, $laterEntries) : [];

            if ($exception instanceof ValidationException && $lostColumns === [] && $this->isTimeChangedAgainLater($entry, $laterEntries)) {
                Log::info('PowerSync upload patch skipped: the same batch changes the departure or arrival time again.', [
                    'user_id' => $userId,
                    'errors' => $exception->errors(),
                    'entry' => $entryPayload,
                ]);

                return PowerSyncUploadEntryResultData::applied(
                    id: $entry->id,
                    type: $entry->type->value,
                    op: $entry->op,
                );
            }

            return $this->reject(
                entryPayload: $entryPayload,
                userId: $userId,
                id: $entry->id,
                type: $entry->type->value,
                op: $entry->op,
                errors: $this->withLostChanges($this->errorsFromException($exception), $lostColumns),
            );
        }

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

        return PowerSyncUploadEntryResultData::applied(
            id: $entry->id,
            type: $entry->type->value,
            op: $entry->op,
            warnings: $warnings,
        );
    }

    /**
     * Whether the row of a PATCH is missing because the client itself deletes it further in the batch.
     * That is the case when a batch is replayed after its last entries failed: nothing is lost.
     *
     * The parent of a missing row is unknown, so deleting any row of a parent table counts. The log
     * keeps the entry for the rare case where it was another row.
     *
     * @param  array<array-key, mixed>  $laterEntries
     */
    private function isDeletedLater(PowerSyncCrudEntryData $entry, array $laterEntries): bool
    {
        $parentTypes = array_column($entry->type->cascadeParents(), 'value');

        return $this->isRowDeletedLater($entry, $laterEntries)
            || array_any($laterEntries, static fn (mixed $later): bool => is_array($later)
                && ($later['op'] ?? null) === PowerSyncCrudEntryData::OP_DELETE
                && in_array($later['type'] ?? null, $parentTypes, true));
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
     * Whether the row of a PATCH is missing because its creation, earlier in the batch, was sent again after another
     * device deleted the row. Staff who read that the change was lost would look for a row that is gone on purpose.
     *
     * @param  list<PowerSyncUploadEntryResultData>  $earlierResults
     */
    private function isCreationIgnored(PowerSyncCrudEntryData $entry, array $earlierResults): bool
    {
        return array_any($earlierResults, static fn (PowerSyncUploadEntryResultData $earlier): bool => $earlier->status === PowerSyncUploadEntryStatus::Applied
            && $earlier->op === PowerSyncCrudEntryData::OP_PUT
            && $earlier->type === $entry->type->value
            && $earlier->id === $entry->id)
            && DeletedRows::has($entry->type, $entry->id);
    }

    /**
     * Whether the device changes the same departure or arrival time again further in the batch. Sent again, the
     * first change finds the result of the last one, and is refused although it had worked. When it is another
     * device that recorded the time, the last change is refused too, and staff read one reason instead of two.
     * It says nothing of the other columns: see {@see self::columnsLostWithTime()}.
     *
     * A first departure or arrival only counts once the trip is completed: before that, it is refused for a reason
     * that the later changes do not repeat.
     *
     * @param  array<array-key, mixed>  $laterEntries
     */
    private function isTimeChangedAgainLater(PowerSyncCrudEntryData $entry, array $laterEntries): bool
    {
        if ($entry->type !== PowerSyncCrudType::Voyages) {
            return false;
        }

        $data = $entry->data ?? [];

        return array_any(['started_at', 'arrived_at'], fn (string $column): bool => array_key_exists($column, $data)
            && array_any($laterEntries, fn (mixed $later): bool => is_array($later)
                && ($later['type'] ?? null) === $entry->type->value
                && ($later['id'] ?? null) === $entry->id
                && is_array($later['data'] ?? null)
                && array_key_exists($column, $later['data'])
                && (isset($later['data']['status']) || $this->saysWhichTimeItChanges($later['data'], $column)))
            && ($this->saysWhichTimeItChanges($data, $column) || $this->hasArrived($entry)));
    }

    /**
     * The other columns of a refused change of time, such as the route, whose new value is nowhere: neither on the
     * departure, where it is when the batch is sent again, nor replaced further in the batch.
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
     * @param  array<array-key, mixed>  $data
     */
    private function saysWhichTimeItChanges(array $data, string $column): bool
    {
        return isset($data["undone_{$column}"]) || array_key_exists("replaced_{$column}", $data);
    }

    private function hasArrived(PowerSyncCrudEntryData $entry): bool
    {
        return Voyage::query()
            ->whereKey(VoyageAlias::resolve($entry)->id)
            ->where('status', VoyageStatus::Completed)
            ->exists();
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
