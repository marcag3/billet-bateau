<?php

namespace App\Actions\PowerSync;

use App\Actions\SendBookingCancelledByStaffNotificationAction;
use App\Actions\SendBookingModifiedNotificationAction;
use App\Actions\SendTripCancellationNotificationAction;
use App\Data\PowerSync\PowerSyncUploadEntryResultData;
use App\Models\Booking;
use App\PowerSync\UnsentEmailWarnings;
use App\PowerSync\UploadFollowUp;
use App\PowerSync\UploadJournal;
use App\PowerSync\UploadOutcome;
use App\Support\ProgramTimezone;
use Illuminate\Database\DetectsConcurrencyErrors;
use Illuminate\Database\DetectsLostConnections;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Lorisleiva\Actions\Concerns\AsAction;
use PDOException;
use Throwable;

/**
 * What an upload does once all its changes are applied: it adds the warnings that depend on all of them, and tells the
 * guests of the bookings that they changed.
 *
 * Done once for each change: whoever takes it from the journal does it, and the same upload received at the same moment
 * waits, then finds the final answers.
 */
final class FollowUpPowerSyncUploadBatchAction
{
    use AsAction;
    use DetectsConcurrencyErrors;
    use DetectsLostConnections;

    /**
     * @param  list<UploadOutcome>  $outcomes  Of the first changes of the upload, in order.
     * @param  list<mixed>  $crud
     * @return list<PowerSyncUploadEntryResultData> The final answers.
     */
    public function handle(array $outcomes, array $crud): array
    {
        if (array_all($outcomes, static fn (UploadOutcome $outcome): bool => $outcome->followUp === null)) {
            return array_column($outcomes, 'result');
        }

        return DB::transaction(function () use ($outcomes, $crud): array {
            $outcomes = array_map(static fn (UploadOutcome $outcome): UploadOutcome => $outcome->followUp === null || $outcome->key === null
                ? $outcome
                : UploadJournal::find($outcome->key, isLocked: true), $outcomes);
            $followUps = array_filter(array_column($outcomes, 'followUp'));
            $followUp = UploadFollowUp::merge($followUps);
            $results = $this->withWarnings($outcomes, $crud, $followUp);

            foreach ($outcomes as $position => $outcome) {
                if ($outcome->followUp !== null) {
                    UploadJournal::record(new UploadOutcome($results[$position], key: $outcome->key));
                }
            }

            // The emails are queued with the answers: a transaction that fails is done again, and queued none.
            $this->tellGuests($followUp);

            return $results;
        });
    }

    /**
     * What the uploads that have not ended promised to the guests of a program: once it is deleted, nothing is left to tell
     * them. Must run in the transaction that deletes it, under its lock.
     */
    public function tellGuestsBeforeDeletion(string $programId): void
    {
        foreach (UploadJournal::followUpsIn($programId) as $followUpsOfDevice) {
            $this->tellGuests(UploadFollowUp::merge($followUpsOfDevice));
        }
    }

    /**
     * @param  list<UploadOutcome>  $outcomes
     * @param  list<mixed>  $crud
     * @return list<PowerSyncUploadEntryResultData>
     */
    private function withWarnings(array $outcomes, array $crud, UploadFollowUp $followUp): array
    {
        $results = array_column($outcomes, 'result');
        $unsentEmails = new UnsentEmailWarnings;
        $positionsByCancelledBooking = [];

        foreach ($outcomes as $position => $outcome) {
            if ($outcome->followUp === null) {
                continue;
            }

            $unsentEmails->collect($position, $outcome->followUp);

            foreach ($outcome->followUp->warnedCancelledWithTripIds as $bookingId) {
                $positionsByCancelledBooking[$bookingId] ??= $position;
            }
        }

        foreach ($positionsByCancelledBooking as $bookingId => $position) {
            $warning = $this->cancelledWithTripWarning($bookingId);

            if ($warning !== null) {
                $results[$position] = $results[$position]->withWarning($warning);
            }
        }

        return $unsentEmails->addTo($results, $crud, $followUp->modifiedIds);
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
     * An email that can never be queued is only reported: the changes are applied, and the other guests get theirs.
     */
    private function tellGuests(UploadFollowUp $followUp): void
    {
        $changedIds = array_unique([...$followUp->modifiedIds, ...$followUp->rescheduledIds]);
        // Telling a guest changes their booking: taken in order, two uploads cannot wait for each other.
        sort($changedIds);

        foreach ($changedIds as $bookingId) {
            $before = $followUp->before[$bookingId] ?? null;

            $this->attempt(static fn () => in_array($bookingId, $followUp->modifiedIds, true)
                ? SendBookingModifiedNotificationAction::run($bookingId, $before)
                : SendBookingModifiedNotificationAction::make()->handleRescheduled($bookingId, $before));
        }

        foreach ($followUp->cancelledByStaffIds as $bookingId) {
            $this->attempt(static fn () => SendBookingCancelledByStaffNotificationAction::run($bookingId));
        }

        foreach ($followUp->cancelledWithTripIds as $bookingId) {
            $this->attempt(static function () use ($bookingId): void {
                $booking = Booking::onlyTrashed()->whereKey($bookingId)->first();

                // The device may have moved the booking or cancelled it on its own since.
                if ($booking?->isCancelledWithTrip()) {
                    SendTripCancellationNotificationAction::run($booking);
                }
            });
        }
    }

    /**
     * In a transaction of its own: a query that fails would end the one around it. A failure that may pass escapes: the
     * journal then keeps what is left to do, and the device sends the upload again.
     *
     * @param  callable(): mixed  $tell
     */
    private function attempt(callable $tell): void
    {
        try {
            DB::transaction(static fn () => $tell());
        } catch (Throwable $exception) {
            if ($this->mayPass($exception)) {
                throw $exception;
            }

            report($exception);
        }
    }

    /**
     * SQLSTATE classes 55 (lock not available) and 57 (query cancelled, server that stops), beside what Laravel knows.
     */
    private function mayPass(Throwable $exception): bool
    {
        return $this->causedByConcurrencyError($exception)
            || $this->causedByLostConnection($exception)
            || ($exception instanceof PDOException && in_array(substr((string) $exception->getCode(), 0, 2), ['55', '57'], true));
    }
}
