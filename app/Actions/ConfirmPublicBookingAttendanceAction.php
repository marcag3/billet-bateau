<?php

namespace App\Actions;

use App\Data\Programs\GuestBookingSummaryData;
use App\Models\Booking;
use App\Support\ArrivalDeadline;
use App\Support\Bookings\GuestBookingRights;
use Illuminate\Validation\ValidationException;

/**
 * Records that a guest answered "I'm coming" to a reminder. Uses the booking's cancellation token.
 */
final class ConfirmPublicBookingAttendanceAction
{
    /**
     * @return array{valid: bool, reason?: string, data?: GuestBookingSummaryData}
     */
    public function preview(string $token): array
    {
        $booking = Booking::findByCancelToken($token);
        $blockReason = $this->blockReason($booking);

        if ($booking === null || $blockReason !== null) {
            return [
                'valid' => false,
                'reason' => $blockReason ?? 'invalid',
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
    public function confirm(string $token): GuestBookingSummaryData
    {
        $booking = Booking::findByCancelToken($token);
        $blockReason = $this->blockReason($booking);

        if ($booking === null || $blockReason !== null) {
            throw ValidationException::withMessages([
                'token' => [$this->blockReasonMessage($blockReason ?? 'invalid')],
            ]);
        }

        if ($booking->attendance_confirmed_at === null) {
            $booking->update(['attendance_confirmed_at' => now()]);
        }

        return GuestBookingSummaryData::forBooking($booking);
    }

    private function blockReason(?Booking $booking): ?string
    {
        if ($booking === null || $booking->trashed() || ! $booking->isConfirmed()) {
            return 'invalid';
        }

        $reason = GuestBookingRights::blockReason($booking);
        if ($reason !== null) {
            return $reason;
        }

        $departure = $booking->trip?->scheduled_departure_at;

        return $departure !== null && now()->gte(ArrivalDeadline::forDeparture($departure))
            ? 'past_deadline'
            : null;
    }

    private function blockReasonMessage(string $reason): string
    {
        return match ($reason) {
            'past_departure' => __('This trip has already departed.'),
            'past_deadline' => __('The arrival deadline has passed. Please see the staff at the dock.'),
            'checked_in' => __('You are already checked in for this trip.'),
            'voyage_started' => __('This trip has already started. Please see the staff at the dock.'),
            default => __('This link is invalid, or the booking was cancelled.'),
        };
    }
}
