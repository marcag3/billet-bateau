<?php

namespace App\PowerSync;

use App\Models\Booking;
use App\Models\Trip;
use Carbon\CarbonImmutable;

/**
 * What staff should know about the upload entry being applied, although it is accepted.
 *
 * Bound with scoped(), so that nothing is left for the next request of the same process.
 */
final class UploadWarnings
{
    /** @var array<string, true> */
    private array $messages = [];

    /** @var array<string, true> */
    private array $cancelledWithTripIds = [];

    /** @var array<string, CarbonImmutable> */
    private array $announcedReschedules = [];

    /** @var array<string, true> */
    private array $announcedCancellationIds = [];

    /**
     * On a deletion, only for a row that stays: the app then tells staff that it was not deleted.
     *
     * @param  string  $message  Worded with `__()`: staff read it.
     */
    public function add(string $message): void
    {
        $this->messages[$message] = true;
    }

    /**
     * Reported once the batch ends, on the first of its entries about this booking. The entries that follow may
     * still take the booking back or board its guests.
     */
    public function addCancelledWithTrip(Booking $booking): void
    {
        $this->cancelledWithTripIds[(string) $booking->getKey()] = true;
    }

    /**
     * @return list<string>
     */
    public function pullCancelledWithTrip(): array
    {
        $ids = array_keys($this->cancelledWithTripIds);
        $this->cancelledWithTripIds = [];

        return $ids;
    }

    /**
     * For a new time that the app said emails would announce. Whether they left is known once the batch ends.
     *
     * @param  CarbonImmutable  $previousDeparture  The time that guests knew.
     */
    public function addAnnouncedReschedule(Trip $trip, CarbonImmutable $previousDeparture): void
    {
        $this->announcedReschedules[(string) $trip->getKey()] = $previousDeparture;
    }

    /**
     * @return array<string, CarbonImmutable> The time that guests knew, by trip id.
     */
    public function pullAnnouncedReschedules(): array
    {
        $previousDepartures = $this->announcedReschedules;
        $this->announcedReschedules = [];

        return $previousDepartures;
    }

    /**
     * The same for a booking that staff cancelled alone.
     */
    public function addAnnouncedCancellation(Booking $booking): void
    {
        $this->announcedCancellationIds[(string) $booking->getKey()] = true;
    }

    /**
     * @return list<string>
     */
    public function pullAnnouncedCancellations(): array
    {
        $ids = array_keys($this->announcedCancellationIds);
        $this->announcedCancellationIds = [];

        return $ids;
    }

    /**
     * What the entries of a refused action noted: they changed nothing.
     */
    public function discard(): void
    {
        $this->messages = $this->cancelledWithTripIds = $this->announcedReschedules = $this->announcedCancellationIds = [];
    }

    public function isEmpty(): bool
    {
        return $this->messages === [];
    }

    /**
     * @return list<string>
     */
    public function pull(): array
    {
        $messages = array_keys($this->messages);
        $this->messages = [];

        return $messages;
    }
}
