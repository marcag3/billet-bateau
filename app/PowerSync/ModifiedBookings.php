<?php

namespace App\PowerSync;

use App\Models\Booking;
use App\Models\Trip;
use App\Support\Bookings\BookingSnapshot;

/**
 * Bookings changed by the upload entry being applied, whose guests get one email once the batch ends: see
 * {@see UploadFollowUp}.
 *
 * Bound with scoped(), so that nothing is left for the next request of the same process.
 */
final class ModifiedBookings
{
    /** @var array<string, BookingSnapshot|null> What the bookings were before the batch, once an entry is applied. */
    private array $beforeBatch = [];

    /** @var array<string, BookingSnapshot|null> */
    private array $before = [];

    /** @var array<string, true> */
    private array $ids = [];

    /** @var array<string, true> */
    private array $rescheduledIds = [];

    /** @var array<string, true> */
    private array $cancelledByStaffIds = [];

    /** @var array<string, true> */
    private array $cancelledWithTripIds = [];

    /**
     * Forgets the batch before.
     */
    public function startBatch(): void
    {
        $this->discard();
        $this->beforeBatch = [];
    }

    /**
     * What to give to {@see self::backTo()} if the action that begins is refused.
     *
     * @return array<string, BookingSnapshot|null>
     */
    public function remembered(): array
    {
        return $this->beforeBatch;
    }

    /**
     * Forgets everything that the entries of a refused action noted: they changed nothing.
     *
     * @param  array<string, BookingSnapshot|null>  $remembered
     */
    public function backTo(array $remembered): void
    {
        $this->discard();
        $this->beforeBatch = $remembered;
    }

    /**
     * Takes up what an entry that was received before had remembered.
     *
     * @param  array<string, BookingSnapshot|null>  $before
     */
    public function continueFrom(array $before): void
    {
        $this->beforeBatch += $before;
    }

    /**
     * Their guests were told in the middle of the batch: what follows starts from what they read.
     *
     * @param  list<string>  $bookingIds
     */
    public function forget(array $bookingIds): void
    {
        $this->beforeBatch = array_diff_key($this->beforeBatch, array_flip($bookingIds));
    }

    /**
     * Call it before an entry writes to a booking or its tickets. Only the first call of the batch counts, so
     * that the guest reads the difference made by the whole batch, and none for a booking it created.
     */
    public function rememberBefore(string $bookingId): void
    {
        if (! array_key_exists($bookingId, $this->beforeBatch) && ! array_key_exists($bookingId, $this->before)) {
            $this->before[$bookingId] = BookingSnapshot::of($bookingId);
        }
    }

    /**
     * Call it before the new time of the trip is written. The bookings of the trip then get one email, together with
     * their own changes, unless the batch puts the time back.
     */
    public function addRescheduled(Trip $trip): void
    {
        $snapshots = BookingSnapshot::ofTrip($trip);
        // Whatever the batch did to a booking before counts first.
        $this->before += array_diff_key($snapshots, $this->beforeBatch);
        $this->rescheduledIds += array_fill_keys(array_keys($snapshots), true);
    }

    public function add(Booking $booking): void
    {
        if (! $booking->trashed() && $booking->isConfirmed()) {
            $this->ids[(string) $booking->getKey()] = true;
        }
    }

    /**
     * For a booking that the entry itself cancelled alone. Only one that was active before the batch counts: nobody heard
     * of one that the batch created, and the guest of one that it restored knows it as cancelled.
     */
    public function addCancelledByStaff(Booking $booking): void
    {
        $id = (string) $booking->getKey();
        $before = $this->beforeBatch[$id] ?? $this->before[$id] ?? null;

        if ($before?->isCancelled === false) {
            $this->cancelledByStaffIds[$id] = true;
        }
    }

    /**
     * For a booking that the entry itself cancelled with its trip.
     */
    public function addCancelledWithTrip(Booking $booking): void
    {
        $this->cancelledWithTripIds[(string) $booking->getKey()] = true;
    }

    private function discard(): void
    {
        $this->before = $this->ids = $this->rescheduledIds = $this->cancelledByStaffIds = $this->cancelledWithTripIds = [];
    }

    /**
     * What the entry that was applied leaves to tell.
     *
     * @return array{
     *     before: array<string, BookingSnapshot|null>,
     *     modifiedIds: list<string>,
     *     rescheduledIds: list<string>,
     *     cancelledByStaffIds: list<string>,
     *     cancelledWithTripIds: list<string>,
     * }
     */
    public function pull(): array
    {
        $noted = [
            'before' => $this->before,
            'modifiedIds' => array_keys($this->ids),
            'rescheduledIds' => array_keys($this->rescheduledIds),
            'cancelledByStaffIds' => array_keys($this->cancelledByStaffIds),
            'cancelledWithTripIds' => array_keys($this->cancelledWithTripIds),
        ];
        $this->beforeBatch += $this->before;
        $this->discard();

        return $noted;
    }
}
