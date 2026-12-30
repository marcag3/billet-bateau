<?php

namespace App\Actions;

use App\Data\Programs\GuestBookingSummaryData;
use App\Models\Booking;
use App\Notifications\BookingCancellationNotification;
use App\Support\BookingMail;
use App\Support\Bookings\BookingLifecycle;
use App\Support\Bookings\GuestBookingRights;
use Illuminate\Support\Facades\DB;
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

        if ($booking->trashed()) {
            return [
                'valid' => false,
                'reason' => 'already_cancelled',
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
     * Cancels a booking for its guest, who gets an email about it, unless they never confirmed it. Does nothing more when
     * it is cancelled already: the answer to a first request may have been lost.
     *
     * @throws ValidationException
     */
    public function cancelBooking(Booking $booking, string $errorKey): GuestBookingSummaryData
    {
        $cancelled = DB::transaction(function () use ($booking, $errorKey): Booking {
            $cancelled = $this->lifecycle->cancelByGuest($booking, $errorKey, function (Booking $locked) use ($errorKey): void {
                $blockReason = GuestBookingRights::currentBlockReason($locked);
                if ($blockReason !== null) {
                    throw ValidationException::withMessages([
                        $errorKey => [$this->blockReasonMessage($blockReason)],
                    ]);
                }
            });

            if ($cancelled->wasChanged('deleted_at') && $cancelled->isConfirmed()) {
                BookingMail::send($cancelled, new BookingCancellationNotification($cancelled));
            }

            return $cancelled;
        });

        return GuestBookingSummaryData::forBooking($cancelled);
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
