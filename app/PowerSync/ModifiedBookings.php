<?php

namespace App\PowerSync;

use App\Models\Booking;
use App\Models\Trip;
use App\Support\Bookings\BookingSnapshot;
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
    private array $rescheduledIds = [];

    /** @var array<string, true> */
    private array $cancelledByStaffIds = [];

    /** @var array<string, true> */
    private array $cancelledWithTripIds = [];

    /** @var array<string, BookingSnapshot|null> */
    private array $before = [];

    /**
     * Call it before an entry writes to a booking or its tickets. Only the first call of the batch counts, so
     * that the guest reads the difference made by the whole batch, and none for a booking it created.
     */
    public function rememberBefore(string $bookingId): void
    {
        if (! array_key_exists($bookingId, $this->before)) {
            $this->before[$bookingId] = BookingSnapshot::of($bookingId);
        }
    }

    /**
     * Call it before the new time of the trip is written, in the transaction of the upload entry. The bookings
     * of the trip then get one email, together with their own changes, unless the batch puts the time back.
     */
    public function addRescheduled(Trip $trip): void
    {
        $snapshots = BookingSnapshot::ofTrip($trip);
        // Whatever the batch did to a booking before counts first.
        $this->before += $snapshots;

        DB::afterCommit(function () use ($snapshots): void {
            $this->rescheduledIds += array_fill_keys(array_keys($snapshots), true);
        });
    }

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
     * For a booking that the entry itself cancelled alone. Only one that was active before the batch counts: a
     * replay may restore it and cancel it again, and nobody heard of one that the batch created.
     */
    public function addCancelledByStaff(Booking $booking): void
    {
        $id = (string) $booking->getKey();

        if (($this->before[$id] ?? null)?->isCancelled !== false) {
            return;
        }

        DB::afterCommit(function () use ($id): void {
            $this->cancelledByStaffIds[$id] = true;
        });
    }

    /**
     * @return list<string>
     */
    public function pullCancelledByStaff(): array
    {
        $ids = array_keys($this->cancelledByStaffIds);
        $this->cancelledByStaffIds = [];

        return $ids;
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
     * What each booking was before the batch, null when unknown, and whether only the time of its trip changed.
     *
     * @return array<string, array{before: BookingSnapshot|null, isOnlyRescheduled: bool}>
     */
    public function pull(): array
    {
        $modified = [];
        foreach (array_keys($this->ids + $this->rescheduledIds) as $id) {
            $modified[$id] = [
                'before' => $this->before[$id] ?? null,
                'isOnlyRescheduled' => ! isset($this->ids[$id]),
            ];
        }

        $this->ids = [];
        $this->rescheduledIds = [];
        $this->before = [];

        return $modified;
    }
}
