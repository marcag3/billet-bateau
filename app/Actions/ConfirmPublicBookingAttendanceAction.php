<?php

namespace App\Actions;

use App\Data\Programs\PublicBookingCancelPreviewData;
use App\Models\Booking;
use App\Support\ArrivalDeadline;
use Illuminate\Validation\ValidationException;

/**
 * Records that a guest answered "I'm coming" to a reminder. Uses the booking's cancellation token.
 */
final class ConfirmPublicBookingAttendanceAction
{
    public function __construct(private readonly CancelPublicBookingAction $cancelAction) {}

    /**
     * @return array{valid: bool, reason?: string, data?: PublicBookingCancelPreviewData}
     */
    public function preview(string $token): array
    {
        $booking = $this->cancelAction->resolveBooking($token);
        $blockReason = $this->blockReason($booking);

        if ($booking === null || $blockReason !== null) {
            return [
                'valid' => false,
                'reason' => $blockReason ?? 'invalid',
            ];
        }

        return [
            'valid' => true,
            'data' => $this->cancelAction->toPreviewData($booking),
        ];
    }

    /**
     * @throws ValidationException
     */
    public function confirm(string $token): PublicBookingCancelPreviewData
    {
        $booking = $this->cancelAction->resolveBooking($token);
        $blockReason = $this->blockReason($booking);

        if ($booking === null || $blockReason !== null) {
            throw ValidationException::withMessages([
                'token' => [$this->blockReasonMessage($blockReason ?? 'invalid')],
            ]);
        }

        if ($booking->attendance_confirmed_at === null) {
            $booking->update(['attendance_confirmed_at' => now()]);
        }

        return $this->cancelAction->toPreviewData($booking);
    }

    private function blockReason(?Booking $booking): ?string
    {
        if ($booking === null || ! $booking->isConfirmed()) {
            return 'invalid';
        }

        $reason = $this->cancelAction->cancellationBlockReason($booking);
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
