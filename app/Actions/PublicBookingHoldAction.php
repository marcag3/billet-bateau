<?php

namespace App\Actions;

use App\Data\Programs\PublicBookingCreatedData;
use App\Enums\PublicBookingStatus;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Notifications\BookingConfirmationNotification;
use App\Support\BookingMail;
use App\Support\Bookings\BookingEmailLimit;
use App\Support\Bookings\BookingLifecycle;
use App\Support\Bookings\BookingLock;
use App\Support\Bookings\GuestBookingLimit;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * What a guest can do with their booking from the device that made it, which alone has the secret.
 *
 * Neither another email nor another address makes the hold longer: seats are never kept past the first delay.
 */
final class PublicBookingHoldAction
{
    public function __construct(private readonly BookingLifecycle $lifecycle) {}

    /**
     * @throws ModelNotFoundException
     */
    public function show(#[\SensitiveParameter] string $token): PublicBookingCreatedData
    {
        return PublicBookingCreatedData::forBooking($this->find($token));
    }

    /**
     * The links of the emails before keep working.
     *
     * @throws ModelNotFoundException|ValidationException
     */
    public function resend(#[\SensitiveParameter] string $token): PublicBookingCreatedData
    {
        $booking = DB::transaction(function () use ($token): Booking {
            $locked = $this->lock($this->find($token));

            if (trim((string) $locked->contact_email) === '') {
                throw ValidationException::withMessages([
                    'contact_email' => [__('This booking has no email address. Enter yours.')],
                ]);
            }

            BookingEmailLimit::hit($locked);

            return $locked;
        });

        SendBookingEmailLinkAction::dispatch($booking);

        return PublicBookingCreatedData::forBooking($booking);
    }

    /**
     * The booking keeps its seats. As for a new booking, a customer signed in with the address has nothing to confirm.
     *
     * @throws ModelNotFoundException|ValidationException
     */
    public function correctEmail(
        #[\SensitiveParameter] string $token,
        string $contactEmail,
        ?Customer $signedInCustomer = null,
    ): PublicBookingCreatedData {
        $contactEmail = trim($contactEmail);
        $email = Customer::normalizeEmail($contactEmail);

        $booking = DB::transaction(function () use ($token, $contactEmail, $email, $signedInCustomer): Booking {
            $booking = $this->find($token);
            $this->assertOnHold($booking);

            $previousEmail = Customer::normalizeEmail((string) $booking->contact_email);
            if ($previousEmail !== $email) {
                GuestBookingLimit::assertNotReached($email);
            }

            $locked = $this->lock($booking);

            if ($previousEmail !== $email) {
                $locked->contact_email = $contactEmail;
                $locked->bookingTickets()->whereRaw('lower(email) = ?', [$previousEmail])->update(['email' => $contactEmail]);
                // An email still on its way creates its link later: that one is refused for its address.
                CustomerLink::query()->where('booking_id', $locked->getKey())->delete();
            }

            BookingEmailLimit::hit($locked);

            $customer = $signedInCustomer?->email === $email ? $signedInCustomer->stillThere() : null;

            if ($customer !== null) {
                $this->lifecycle->confirmByGuest($locked, $customer);
                CustomerLink::useAllOf($locked);
            } else {
                $locked->save();
            }

            return $locked;
        });

        if ($booking->isConfirmed()) {
            BookingMail::send($booking, new BookingConfirmationNotification($booking));
        } else {
            SendBookingEmailLinkAction::dispatch($booking);
        }

        return PublicBookingCreatedData::forBooking($booking);
    }

    private function find(#[\SensitiveParameter] string $token): Booking
    {
        return Booking::findByGuestToken($token) ?? throw (new ModelNotFoundException)->setModel(Booking::class);
    }

    /**
     * A guest who opens the link at the same moment waits for this change, or is waited for.
     */
    private function lock(Booking $booking): Booking
    {
        $this->assertOnHold($booking);
        $locked = BookingLock::acquireForGuest($booking, 'booking');
        $this->assertOnHold($locked);

        return $locked;
    }

    private function assertOnHold(Booking $booking): void
    {
        $refusal = PublicBookingStatus::of($booking)->refusal();

        if ($refusal !== null) {
            throw ValidationException::withMessages(['booking' => [$refusal]]);
        }
    }
}
