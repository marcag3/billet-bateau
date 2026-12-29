<?php

namespace App\Support\Bookings;

use App\Data\PowerSync\Bookings\BookingPatchData;
use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\Voyage;
use App\Support\Trips\TripSeatOccupancy;
use Closure;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Optional;

/**
 * Every transition of a booking: cancelled, cancelled with its trip, restored, moved, confirmed. It changes together
 * the columns that go together, under the locks of {@see BookingLock}, and nothing else writes `cancelled_by` or
 * `cancelled_by_voyage_id`.
 *
 * A guest changes the booking that they see: they are refused when it has just changed. Staff may write late from a
 * device offline: their change applies to whatever the booking has become, except that the cancellation of its guest
 * or of its trip stays.
 *
 * Emails and warnings are left to the caller. Unless said otherwise, call it inside a transaction, so that a refusal
 * leaves nothing behind.
 */
final class BookingLifecycle
{
    /**
     * Applies the cancellation, restoration, move and confirmation that staff ask for in one change.
     *
     * @param  Closure(Booking): void  $edit  Checks the change and fills the other columns. It gets the booking under
     *                                        the locks, before anything is written.
     *
     * @throws ValidationException when the change is refused
     */
    public function changeByStaff(Booking $seen, BookingPatchData $change, Closure $edit): BookingChange
    {
        $tripId = $change->trip_id instanceof Optional ? null : $change->trip_id;
        $booking = BookingLock::acquire((string) $seen->getKey(), $seen->trip_id, $tripId) ?? $seen;
        $previouslyCancelledAt = $booking->deleted_at;

        $edit($booking);

        $isMoved = $tripId !== null && $booking->trip_id !== $tripId;

        if ($isMoved) {
            $booking->trip_id = $tripId;
        }

        $cancelledVoyage = $booking->trip()->first()?->cancelledVoyage();
        // The device did not know that the trip was cancelled.
        $staysCancelledWithTrip = $cancelledVoyage !== null && ! $isMoved && $booking->isCancelledWithTrip();
        $isRestored = $previouslyCancelledAt !== null
            && ! $staysCancelledWithTrip
            && ($change->deleted_at === null || ($change->deleted_at instanceof Optional && $isMoved));

        if (is_string($change->deleted_at) && ! $this->isCancelledByGuest($booking)) {
            $this->fillCancellation($booking, $change->deleted_at, BookingCancelledBy::Staff);
        }

        if ($isRestored) {
            if ($change->deleted_at === null) {
                $this->assertNotCancelledWithTrip($booking);
            }

            $this->fillCancellation($booking, null);
        }

        if (! $change->cancelled_by_voyage_id instanceof Optional) {
            $this->fillCancelledByVoyage($booking, $change->cancelled_by_voyage_id);
        }

        $isConfirmed = ! $booking->isConfirmed() && ($change->confirmation_expires_at === null || $isMoved || $isRestored);
        $isGuestUnaware = $isConfirmed
            && $booking->isCancelledWithTrip()
            && $booking->confirmation_expires_at?->lte($booking->deleted_at);

        if ($isConfirmed) {
            $this->fillConfirmation($booking);
        }

        if ($isMoved || $isRestored) {
            $this->restartDepartureFollowUp($booking);
        }

        $isCancelledWithTrip = $cancelledVoyage !== null && ! $booking->trashed();
        $hasLeftSomeoneAboard = false;
        $save = function () use ($booking, $isMoved, &$hasLeftSomeoneAboard): void {
            $booking->save();

            if ($isMoved) {
                // A seat given away on the previous trip is a normal reservation on the new one.
                $booking->bookingTickets()->update(['released_at' => null]);
                $hasLeftSomeoneAboard = BoardedBooking::leavePreviousTrips($booking);
            }
        };

        if (($isMoved || $isRestored) && ! $isCancelledWithTrip) {
            TripSeatOccupancy::guard((string) $booking->trip_id, 'data.trip_id', $save);
        } else {
            // On a cancelled trip, the booking gives up its seats at once. Otherwise, like boarding, a confirmation on
            // the dock is accepted even over capacity: these guests are there, and a rejected upload would take them
            // off the list. The lock of the trip makes sure that a guest booking online at the same moment sees their
            // seats as taken.
            $save();
        }

        if ($isCancelledWithTrip) {
            $this->cancel($booking, BookingCancelledBy::Staff, $cancelledVoyage);
        }

        return new BookingChange(
            booking: $booking,
            previouslyCancelledAt: $previouslyCancelledAt,
            isMoved: $isMoved,
            isRestored: $isRestored,
            isConfirmed: $isConfirmed,
            isCancelledWithTrip: $isCancelledWithTrip,
            staysCancelledWithTrip: $staysCancelledWithTrip,
            isGuestUnaware: $isGuestUnaware,
            hasLeftSomeoneAboard: $hasLeftSomeoneAboard,
        );
    }

    /**
     * Cancels a booking that staff delete. One that is cancelled already stays as it is.
     *
     * @param  Closure(Booking): void  $assertAllowed  Gets the booking under the locks.
     */
    public function cancelByStaff(Booking $seen, Closure $assertAllowed): void
    {
        $booking = BookingLock::acquire((string) $seen->getKey(), $seen->trip_id);

        if ($booking === null || $booking->trashed()) {
            return;
        }

        $assertAllowed($booking);
        $this->cancel($booking, BookingCancelledBy::Staff);
    }

    /**
     * Opens its own transaction. A booking that is cancelled already stays as it is: the guest may send the request
     * again before the end of the first one. `wasChanged()` tells whether this one cancelled it.
     *
     * @param  Closure(Booking): void  $assertAllowed  Gets the booking under the locks.
     *
     * @throws ValidationException when the booking has just changed
     */
    public function cancelByGuest(Booking $seen, string $errorKey, Closure $assertAllowed): Booking
    {
        return DB::transaction(function () use ($seen, $errorKey, $assertAllowed): Booking {
            $current = BookingLock::acquire((string) $seen->getKey(), $seen->trip_id);

            if ($current?->trashed() === true) {
                return $current;
            }

            $booking = BookingLock::acquireForGuest($seen, $errorKey);
            $assertAllowed($booking);
            $this->cancel($booking, BookingCancelledBy::Customer);

            return $booking;
        });
    }

    /**
     * Opens its own transaction. The seats of the first trip are given up only if the other trip has enough. A booking
     * that is on the other trip already stays as it is, without `$assertAllowed`, like for a cancellation.
     *
     * @param  Closure(Booking): void  $assertAllowed  Gets the booking under the locks, still on its first trip.
     *
     * @throws ValidationException when the booking has just changed, or the trip is full
     */
    public function moveByGuest(Booking $seen, string $tripId, Closure $assertAllowed): void
    {
        DB::transaction(function () use ($seen, $tripId, $assertAllowed): void {
            $current = BookingLock::acquire((string) $seen->getKey(), $seen->trip_id, $tripId);

            if ($current?->trip_id === $tripId && ! $current->trashed()) {
                return;
            }

            $booking = BookingLock::acquireForGuest($seen, 'booking', $tripId);
            $assertAllowed($booking);

            TripSeatOccupancy::guard($tripId, 'trip_id', function () use ($booking, $tripId): void {
                $booking->trip_id = $tripId;
                $this->restartDepartureFollowUp($booking);
                $booking->save();
            });
        });
    }

    /**
     * The guest proved that the address of the booking is theirs. Lock the booking first, with {@see BookingLock}, and
     * check that its confirmation is not expired: others may have its seats by then.
     *
     * @return bool Whether it was not confirmed yet.
     */
    public function confirmByGuest(Booking $locked, Customer $customer): bool
    {
        $isConfirmed = ! $locked->isConfirmed();
        $locked->customer_id = $customer->getKey();

        if ($isConfirmed) {
            $this->fillConfirmation($locked);
        }

        $locked->save();

        return $isConfirmed;
    }

    /**
     * Cancels the active bookings of the trip of a departure that staff cancel, so that restoring it brings them back.
     *
     * @return Collection<int, Booking> The bookings that it cancelled.
     */
    public function cancelAllWithTrip(Voyage $voyage): Collection
    {
        BookingLock::trips($voyage->trip_id);

        return Booking::query()
            ->where('trip_id', $voyage->trip_id)
            ->get()
            ->each(fn (Booking $booking) => $this->cancel($booking, BookingCancelledBy::Staff, $voyage));
    }

    /**
     * Brings back the bookings that were cancelled with the trip of this departure, and no other.
     *
     * @return Collection<int, Booking> The bookings that it restored.
     */
    public function restoreAllWithTrip(Voyage $voyage): Collection
    {
        // A sale made offline may be cancelled with the trip until this lock.
        BookingLock::trips($voyage->trip_id);

        return Booking::onlyTrashed()
            ->where('cancelled_by_voyage_id', $voyage->getKey())
            ->get()
            ->each(function (Booking $booking): void {
                $this->fillCancellation($booking, null);
                $this->restartDepartureFollowUp($booking);
                $booking->save();
            });
    }

    /**
     * Cancels a new booking when its trip is cancelled, which a device offline did not know. The trip must be locked.
     */
    public function cancelIfTripIsCancelled(Booking $booking): bool
    {
        $cancelledVoyage = $booking->trip()->first()?->cancelledVoyage();

        if ($cancelledVoyage === null) {
            return false;
        }

        $this->cancel($booking, BookingCancelledBy::Staff, $cancelledVoyage);

        return true;
    }

    private function cancel(Booking $booking, BookingCancelledBy $cancelledBy, ?Voyage $voyage = null): void
    {
        $this->fillCancellation($booking, now(), $cancelledBy, $voyage);
        $booking->save();
    }

    /**
     * @param  \DateTimeInterface|string|null  $at  Null when the booking is active again.
     * @param  Voyage|null  $voyage  The departure that the booking is cancelled with, and restored with.
     */
    private function fillCancellation(
        Booking $booking,
        \DateTimeInterface|string|null $at,
        ?BookingCancelledBy $cancelledBy = null,
        ?Voyage $voyage = null,
    ): void {
        $booking->deleted_at = $at;
        $booking->cancelled_by = $cancelledBy;
        // The email of the guest reads the reason from the departure.
        $booking->cancelledByVoyage()->associate($voyage);
    }

    /**
     * @throws ValidationException
     */
    private function fillCancelledByVoyage(Booking $booking, ?string $voyageId): void
    {
        if ($voyageId !== null
            && Voyage::query()->whereKey($voyageId)->where('program_id', $booking->program_id)->doesntExist()) {
            throw ValidationException::withMessages([
                'data.cancelled_by_voyage_id' => __('The selected voyage is invalid.'),
            ]);
        }

        $booking->cancelledByVoyage()->associate($voyageId);
    }

    /**
     * The guest gets an email about the departure right away.
     */
    private function fillConfirmation(Booking $booking): void
    {
        $booking->confirmation_expires_at = null;
        $booking->departure_informed_at = now();
    }

    /**
     * Starts reminders over after the booking moved to another trip or was restored. The guest gets an email about it
     * right away, so reminders that were due before now are not sent.
     */
    private function restartDepartureFollowUp(Booking $booking): void
    {
        $booking->early_reminder_sent_at = null;
        $booking->morning_reminder_sent_at = null;
        $booking->attendance_confirmed_at = null;
        $booking->departure_informed_at = now();
    }

    private function isCancelledByGuest(Booking $booking): bool
    {
        return $booking->trashed() && $booking->cancelled_by === BookingCancelledBy::Customer;
    }

    /**
     * @throws ValidationException
     */
    private function assertNotCancelledWithTrip(Booking $booking): void
    {
        if ($booking->cancelled_by_voyage_id !== null) {
            throw ValidationException::withMessages([
                'booking' => __('This booking was cancelled with the trip and cannot be restored individually.'),
            ]);
        }
    }
}
