<?php

namespace App\Actions;

use App\Data\Programs\GuestBookingSummaryData;
use App\Models\Booking;
use App\Notifications\BookingCancellationNotification;
use App\Support\AppLocale;
use App\Support\BookingMailFormatter;
use App\Support\Bookings\BookingLifecycle;
use App\Support\Bookings\GuestBookingRights;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;

final class CancelPublicBookingAction
{
    public function __construct(private readonly BookingLifecycle $lifecycle) {}

    /**
     * @return array{valid: bool, reason?: string, data?: GuestBookingSummaryData}
     */
    public function preview(string $token): array
    {
        $booking = Booking::findByCancelToken($token);

        if ($booking === null) {
            return [
                'valid' => false,
                'reason' => 'invalid',
            ];
        }

        $blockReason = GuestBookingRights::blockReason($booking);
        if ($blockReason !== null) {
            return [
                'valid' => false,
                'reason' => $blockReason,
            ];
        }

        return [
            'valid' => true,
            'data' => GuestBookingSummaryData::forBooking($booking),
        ];
    }

    /**
     * @throws ValidationException
     */
    public function cancel(string $token): GuestBookingSummaryData
    {
        $booking = Booking::findByCancelToken($token);

        if ($booking === null) {
            throw ValidationException::withMessages([
                'token' => [__('This cancellation link is invalid.')],
            ]);
        }

        return $this->cancelBooking($booking, 'token');
    }

    /**
     * Cancels a booking for its guest, who gets an email about it.
     *
     * @throws ValidationException
     */
    public function cancelBooking(Booking $booking, string $errorKey): GuestBookingSummaryData
    {
        $cancelled = $this->lifecycle->cancelByGuest($booking, $errorKey, function (Booking $locked) use ($errorKey): void {
            $blockReason = GuestBookingRights::currentBlockReason($locked);
            if ($blockReason !== null) {
                throw ValidationException::withMessages([
                    $errorKey => [$this->blockReasonMessage($blockReason)],
                ]);
            }
        });

        // First: it loads whole rows, which the email then completes with what it needs besides.
        $summary = GuestBookingSummaryData::forBooking($cancelled);
        $cancelled->loadMissing(BookingMailFormatter::RELATIONS);

        Notification::route('mail', $cancelled->contact_email)
            ->notify((new BookingCancellationNotification($cancelled))->locale(AppLocale::normalize($cancelled->contact_locale)));

        return $summary;
    }

    private function blockReasonMessage(string $reason): string
    {
        return match ($reason) {
            'past_departure' => __('This booking can no longer be cancelled because the trip has already departed.'),
            'checked_in' => __('This booking can no longer be cancelled because check-in has already started.'),
            'voyage_started' => __('This booking can no longer be cancelled because the trip has already started.'),
            'seat_released' => __('This booking can no longer be cancelled because your seat has been given away.'),
            default => __('This cancellation link is invalid.'),
        };
    }
}
