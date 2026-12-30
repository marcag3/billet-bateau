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
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Lorisleiva\Actions\Concerns\AsAction;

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

        [$results, $followUp] = DB::transaction(function () use ($outcomes, $crud): array {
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

            return [$results, $followUp];
        });

        // Only now: a transaction that fails is done again, and nobody gets the email twice.
        $this->tellGuests($followUp);

        return $results;
    }

    /**
     * Does the same before the end of the upload.
     *
     * @param  list<UploadOutcome>  $outcomes
     * @param  list<mixed>  $crud
     * @return list<UploadOutcome> With nothing left to do.
     */
    public function settle(array $outcomes, array $crud): array
    {
        return array_map(
            static fn (UploadOutcome $outcome, PowerSyncUploadEntryResultData $result): UploadOutcome => new UploadOutcome($result, key: $outcome->key),
            $outcomes,
            $this->handle($outcomes, $crud),
        );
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
     * An email that cannot be queued is only reported: the changes are applied, and the other guests get theirs.
     */
    private function tellGuests(UploadFollowUp $followUp): void
    {
        foreach (array_unique([...$followUp->modifiedIds, ...$followUp->rescheduledIds]) as $bookingId) {
            $before = $followUp->before[$bookingId] ?? null;

            rescue(static fn () => in_array($bookingId, $followUp->modifiedIds, true)
                ? SendBookingModifiedNotificationAction::run($bookingId, $before)
                : SendBookingModifiedNotificationAction::make()->handleRescheduled($bookingId, $before));
        }

        foreach ($followUp->cancelledByStaffIds as $bookingId) {
            rescue(static fn () => SendBookingCancelledByStaffNotificationAction::run($bookingId));
        }

        foreach ($followUp->cancelledWithTripIds as $bookingId) {
            rescue(static function () use ($bookingId): void {
                $booking = Booking::onlyTrashed()->whereKey($bookingId)->first();

                // The device may have moved the booking or cancelled it on its own since.
                if ($booking?->isCancelledWithTrip()) {
                    SendTripCancellationNotificationAction::run($booking);
                }
            });
        }
    }
}
