<?php

namespace App\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\PowerSyncUploadEntryResultData;
use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Trip;
use App\Support\ProgramTimezone;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Log;

/**
 * The emails that the app announced to staff for the changes of one upload batch, and that did not leave because
 * the changes arrived after the departure.
 *
 * Worked out from the saved state, so that a batch sent again after a lost answer gives the same warnings. Each
 * goes on the first entry of the batch about its trip or booking.
 */
final class UnsentEmailWarnings
{
    /** @var array<string, array{position: int, previousDeparture: CarbonImmutable}> */
    private array $reschedules = [];

    /** @var array<string, int> */
    private array $cancellations = [];

    /**
     * Takes what the entry at this position announced.
     */
    public function collect(int $position, UploadWarnings $warnings): void
    {
        foreach ($warnings->pullAnnouncedReschedules() as $tripId => $previousDeparture) {
            $this->reschedules[$tripId] ??= ['position' => $position, 'previousDeparture' => $previousDeparture];
        }

        foreach ($warnings->pullAnnouncedCancellations() as $bookingId) {
            $this->cancellations[$bookingId] ??= $position;
        }
    }

    /**
     * Call it once the emails of the batch have left.
     *
     * @param  list<PowerSyncUploadEntryResultData>  $results
     * @param  array<array-key, mixed>  $crud
     * @return list<PowerSyncUploadEntryResultData>
     */
    public function addTo(array $results, array $crud): array
    {
        // Nobody heard of a booking that the batch itself creates.
        $createdIds = array_column(array_filter($crud, static fn (mixed $entry): bool => is_array($entry)
            && ($entry['type'] ?? null) === PowerSyncCrudType::Bookings->value
            && ($entry['op'] ?? null) === PowerSyncCrudEntryData::OP_PUT), 'id');

        foreach ($this->reschedules as $tripId => ['position' => $position, 'previousDeparture' => $previousDeparture]) {
            $results[$position] = $this->warn(
                $results[$position],
                $this->rescheduleWarning($tripId, $previousDeparture, $createdIds),
            );
        }

        foreach (array_diff_key($this->cancellations, array_flip($createdIds)) as $bookingId => $position) {
            $results[$position] = $this->warn($results[$position], $this->cancellationWarning($bookingId));
        }

        return $results;
    }

    private function warn(PowerSyncUploadEntryResultData $result, ?string $warning): PowerSyncUploadEntryResultData
    {
        if ($warning === null) {
            return $result;
        }

        Log::info('PowerSync upload entry applied too late for its emails.', [
            'type' => $result->type,
            'id' => $result->id,
            'warning' => $warning,
        ]);

        return $result->withWarning($warning);
    }

    /**
     * @param  list<mixed>  $createdIds
     */
    private function rescheduleWarning(string $tripId, CarbonImmutable $previousDeparture, array $createdIds): ?string
    {
        $trip = Trip::query()->with('program')->find($tripId);

        // The batch may have put the time back.
        if ($trip === null || $trip->scheduled_departure_at->equalTo($previousDeparture)) {
            return null;
        }

        $count = $trip->bookings()
            ->whereKeyNot($createdIds)
            ->tap($this->missedEmail(...))
            // Told since: with their own changes in the same batch, or by the first upload of a batch sent again.
            ->where(static fn (Builder $query) => $query
                ->whereNull('departure_informed_at')
                ->orWhere('departure_informed_at', '<', $trip->updated_at))
            ->count();

        return $count === 0 ? null : trans_choice(
            'The time change of the :time trip was received after the departure: :count guest was not told.|The time change of the :time trip was received after the departure: :count guests were not told.',
            $count,
            ['time' => $this->time($trip)],
        );
    }

    private function cancellationWarning(string $bookingId): ?string
    {
        $booking = Booking::onlyTrashed()
            ->whereKey($bookingId)
            ->where('cancelled_by', BookingCancelledBy::Staff)
            ->whereNull('cancelled_by_voyage_id')
            ->has('bookingTickets')
            ->tap($this->missedEmail(...))
            ->with('trip.program')
            ->first();

        // Before the departure, the email left: this is the same batch, sent again.
        if ($booking?->trip === null
            || ($booking->updated_at < $booking->trip->scheduled_departure_at && ! $booking->hasDeparted())) {
            return null;
        }

        return __('Let :name know: the cancellation of their booking on the :time trip was received after the departure, and no email was sent.', [
            'name' => $booking->contact_name,
            'time' => $this->time($booking->trip),
        ]);
    }

    /**
     * Bookings that would have had an email before the departure, which is past, and whose guests did not board.
     * The counterpart of {@see Booking::isAwaitingDeparture()}.
     *
     * @param  Builder<Booking>  $query
     */
    private function missedEmail(Builder $query): void
    {
        $query
            ->whereNull('confirmation_expires_at')
            ->whereRaw("trim(coalesce(contact_email, '')) <> ''")
            ->whereDoesntHave('checkIn')
            ->whereDoesntHave('passengers')
            ->whereHas('trip', static fn (Builder $trip) => $trip
                ->where('scheduled_departure_at', '<=', now())
                ->orWhereHas('voyages', static fn (Builder $voyages) => $voyages->whereIn('status', [VoyageStatus::Underway, VoyageStatus::Completed])));
    }

    private function time(Trip $trip): string
    {
        return ProgramTimezone::formatTime($trip->scheduled_departure_at, app()->getLocale(), $trip->program);
    }
}
