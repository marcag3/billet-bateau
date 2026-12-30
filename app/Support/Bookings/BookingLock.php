<?php

namespace App\Support\Bookings;

use App\Models\Booking;
use App\Models\Program;
use App\Models\Trip;
use App\Models\Voyage;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * The locks of whoever changes a booking, always taken in the same order to avoid deadlocks: the trips by id, the
 * booking, then the voyages, and last the account of the guest, which the database locks too. Must run inside a
 * transaction.
 */
final class BookingLock
{
    /**
     * Waits for whoever holds the same name, for what has no row to lock yet. Comes before the rows.
     */
    public static function name(string $name): void
    {
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$name]);
    }

    /**
     * Nobody can join or leave these trips meanwhile.
     */
    public static function trips(?string ...$tripIds): void
    {
        Trip::query()->whereKey(array_values(array_filter($tripIds)))->orderBy('id')->lockForUpdate()->get(['id']);
    }

    /**
     * Nobody can board any departure of the program meanwhile, nor create one. The departures come last: some have no
     * trip to lock, and boarding someone waits for theirs. Null when the program is gone.
     */
    public static function program(string $programId): ?Program
    {
        Trip::query()->where('program_id', $programId)->orderBy('id')->lockForUpdate()->get(['id']);
        $program = Program::query()->whereKey($programId)->lockForUpdate()->first();
        Voyage::query()->where('program_id', $programId)->orderBy('id')->lockForUpdate()->get(['id']);

        return $program;
    }

    /**
     * Reads the booking again, cancelled or not. Name every trip that the change is about: discovering another one
     * once the booking is locked would break the order.
     */
    public static function acquire(string $bookingId, ?string ...$tripIds): ?Booking
    {
        self::trips(...$tripIds);

        return Booking::withTrashed()->whereKey($bookingId)->lockForUpdate()->first();
    }

    /**
     * Also locks what a guest's change depends on, and refuses it when the booking was cancelled, moved to another
     * trip or given to another address since they read it. The voyages are only shared: staff updating one wait, or
     * are waited for.
     *
     * @throws ValidationException
     */
    public static function acquireForGuest(Booking $seen, string $errorKey, ?string $targetTripId = null): Booking
    {
        $booking = self::acquire((string) $seen->getKey(), $seen->trip_id, $targetTripId);
        Voyage::query()->whereIn('trip_id', array_filter([$seen->trip_id, $targetTripId]))->orderBy('id')->sharedLock()->get(['id']);

        if (
            $booking === null
            || $booking->trashed()
            || $booking->trip_id !== $seen->trip_id
            || $booking->contact_email !== $seen->contact_email
        ) {
            throw ValidationException::withMessages([
                $errorKey => [__('This booking has just changed. Reload the page and try again.')],
            ]);
        }

        return $booking;
    }
}
