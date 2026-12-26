<?php

namespace App\Actions\PowerSync;

use App\Actions\SendBookingCancelledByStaffNotificationAction;
use App\Actions\SendBookingModifiedNotificationAction;
use App\Actions\SendTripCancellationNotificationAction;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\PowerSyncUploadBatchResultData;
use App\Data\PowerSync\PowerSyncUploadEntryResultData;
use App\Data\PowerSync\PowerSyncUploadEntryStatus;
use App\Models\Booking;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\PowerSyncCrudType;
use App\PowerSync\PowerSyncUploadRouter;
use App\PowerSync\UnsentEmailWarnings;
use App\PowerSync\UploadWarnings;
use App\Support\ProgramTimezone;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Lorisleiva\Actions\Concerns\AsAction;
use Spatie\LaravelData\Exceptions\CannotCastDate;

final class ApplyPowerSyncUploadBatchAction
{
    use AsAction;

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

        foreach (array_values($crud) as $position => $entryPayload) {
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

            $results[] = $this->applyEntry($entryPayload, $userId, array_slice($crud, $position + 1));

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
            ->withCount(['bookingTickets', 'passengers'])
            ->first();

        if (
            $booking?->trip === null
            || ! $booking->isCancelledWithTrip()
            || ($booking->passengers_count > 0 && $booking->passengers_count >= $booking->booking_tickets_count)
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
     * @param  array<array-key, mixed>  $laterEntries
     */
    private function applyEntry(array $entryPayload, string $userId, array $laterEntries): PowerSyncUploadEntryResultData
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
            $warnings = DB::transaction(function () use ($entry, $userId): array {
                // Left by an entry that was refused.
                $this->uploadWarnings->pull();
                $this->uploadWarnings->pullCancelledWithTrip();
                $this->uploadWarnings->pullAnnouncedReschedules();
                $this->uploadWarnings->pullAnnouncedCancellations();

                $this->router->apply($entry, $userId);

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

            if ($exception instanceof ValidationException && $this->isRecordedAgainLater($entry, $laterEntries)) {
                Log::info('PowerSync upload undo skipped: the same batch records the departure or arrival again.', [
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
                errors: $this->errorsFromException($exception),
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
     * Whether the entry undoes a departure or an arrival that the device records again further in the batch.
     * Sent again, the undo finds the second one, and is refused although it had worked: nothing is lost.
     *
     * @param  array<array-key, mixed>  $laterEntries
     */
    private function isRecordedAgainLater(PowerSyncCrudEntryData $entry, array $laterEntries): bool
    {
        return $entry->type === PowerSyncCrudType::Voyages
            && array_any(['started_at', 'arrived_at'], static fn (string $column): bool => isset($entry->data["undone_{$column}"])
                && array_any($laterEntries, static fn (mixed $later): bool => is_array($later)
                    && ($later['type'] ?? null) === $entry->type->value
                    && ($later['id'] ?? null) === $entry->id
                    && isset($later['data'][$column], $later['data']['status'])));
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
