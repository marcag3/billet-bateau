<?php

namespace App\PowerSync;

use App\Models\Booking;

/**
 * What staff should know about the upload entry being applied, although it is accepted.
 *
 * Bound with scoped(), so that nothing is left for the next request of the same process. Work warnings
 * out from the current state, not from what the entry changes: a replayed entry then gives them again.
 */
final class UploadWarnings
{
    /** @var array<string, true> */
    private array $messages = [];

    /** @var array<string, true> */
    private array $cancelledWithTripIds = [];

    /**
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
