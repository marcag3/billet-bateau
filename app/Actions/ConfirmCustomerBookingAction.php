<?php

namespace App\Actions;

use App\Enums\PublicBookingStatus;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Notifications\BookingConfirmationNotification;
use App\Support\BookingMail;
use App\Support\Bookings\BookingLifecycle;
use App\Support\Bookings\BookingLock;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Confirms a booking on hold from the account of its guest: signed in, they proved already that the address is theirs.
 */
final class ConfirmCustomerBookingAction
{
    public function __construct(private readonly BookingLifecycle $lifecycle) {}

    /**
     * Does nothing when the booking is confirmed already: the guest may press twice, or have opened the emailed link.
     *
     * @param  Booking  $booking  Made with the address of the customer, cancelled or not.
     *
     * @throws ValidationException when the booking is no longer on hold
     */
    public function handle(Booking $booking, Customer $customer): void
    {
        DB::transaction(function () use ($booking, $customer): void {
            if (! $this->isOnHold($booking)) {
                return;
            }

            $locked = BookingLock::acquireForGuest($booking, 'booking');

            if (! $this->isOnHold($locked)) {
                return;
            }

            CustomerLink::useAllOf($locked);
            $this->lifecycle->confirmByGuest($locked, $customer);
            BookingMail::send($locked, new BookingConfirmationNotification($locked));
        });
    }

    /**
     * @return bool False when it is confirmed.
     *
     * @throws ValidationException when it is neither on hold nor confirmed
     */
    private function isOnHold(Booking $booking): bool
    {
        $status = PublicBookingStatus::of($booking);

        if ($status === PublicBookingStatus::Confirmed) {
            return false;
        }

        $refusal = $status->refusal();

        if ($refusal !== null) {
            throw ValidationException::withMessages(['booking' => [$refusal]]);
        }

        return true;
    }
}
