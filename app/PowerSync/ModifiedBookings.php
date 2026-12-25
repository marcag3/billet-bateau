<?php

namespace App\PowerSync;

use App\Models\Booking;
use Illuminate\Support\Facades\DB;

/**
 * Bookings changed by the current upload batch, whose guests get one email once the batch ends.
 *
 * Bound with scoped(), so that nothing is left for the next request of the same process.
 */
final class ModifiedBookings
{
    /** @var array<string, true> */
    private array $ids = [];

    /** @var array<string, true> */
    private array $cancelledWithTripIds = [];

    /**
     * Keeps the booking only if the transaction of its upload entry is committed.
     */
    public function add(Booking $booking): void
    {
        if ($booking->trashed() || ! $booking->isConfirmed()) {
            return;
        }

        $id = (string) $booking->getKey();

        DB::afterCommit(function () use ($id): void {
            $this->ids[$id] = true;
        });
    }

    /**
     * For a booking that the entry itself cancelled with its trip, so that a replay announces nothing.
     */
    public function addCancelledWithTrip(Booking $booking): void
    {
        $id = (string) $booking->getKey();

        DB::afterCommit(function () use ($id): void {
            $this->cancelledWithTripIds[$id] = true;
        });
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
     * @return list<string>
     */
    public function pull(): array
    {
        $ids = array_keys($this->ids);
        $this->ids = [];

        return $ids;
    }
}
