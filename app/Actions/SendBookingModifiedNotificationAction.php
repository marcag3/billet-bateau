<?php

namespace App\Actions;

use App\Models\Booking;
use App\Notifications\BookingModifiedNotification;
use App\Support\AppLocale;
use App\Support\BookingMailFormatter;
use App\Support\Bookings\BookingSnapshot;
use Illuminate\Support\Facades\Notification;
use Lorisleiva\Actions\Concerns\AsAction;

/**
 * Tells the guest that their booking changed, with its saved state. Call it once per request or upload
 * batch, after the last change, with what the booking was before the first one if it is known.
 */
final class SendBookingModifiedNotificationAction
{
    use AsAction;

    public function handle(string $bookingId, ?BookingSnapshot $before = null): void
    {
        $booking = $this->find($bookingId);

        if ($booking !== null) {
            $this->send($booking, $before);
        }
    }

    /**
     * For a booking whose trip changed time, and nothing else.
     */
    public function handleRescheduled(string $bookingId, ?BookingSnapshot $before): void
    {
        $booking = $this->find($bookingId);

        if ($booking !== null && $before?->hasOtherDepartureThan($booking) && $booking->isAwaitingDeparture()) {
            $this->send($booking, $before, isAboutTripTime: true);
        }
    }

    private function find(string $bookingId): ?Booking
    {
        return Booking::query()
            ->whereKey($bookingId)
            ->with(BookingMailFormatter::RELATIONS)
            ->first();
    }

    private function send(Booking $booking, ?BookingSnapshot $before, bool $isAboutTripTime = false): void
    {
        if (! $booking->isConfirmed() || trim((string) $booking->contact_email) === '') {
            return;
        }

        Notification::route('mail', $booking->contact_email)
            ->notify(
                (new BookingModifiedNotification($booking, $before, $isAboutTripTime))
                    ->locale(AppLocale::normalize($booking->contact_locale)),
            );

        // The email gives the new time: a reminder due on the same day would repeat it.
        if ($before?->hasOtherDepartureThan($booking)) {
            $booking->update(['departure_informed_at' => now()]);
        }
    }
}
