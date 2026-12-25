<?php

namespace App\Enums;

use App\Models\Booking;

/**
 * Where a booking made online stands, for the page that its guest booked from.
 */
enum PublicBookingStatus: string
{
    case Pending = 'pending';
    case Confirmed = 'confirmed';
    case Expired = 'expired';
    case Cancelled = 'cancelled';
    case TripCancelled = 'trip_cancelled';
    case Departed = 'departed';

    public static function of(Booking $booking): self
    {
        return match (true) {
            $booking->isCancelledWithTrip() => self::TripCancelled,
            $booking->trashed() => self::Cancelled,
            $booking->isConfirmed() => self::Confirmed,
            $booking->isConfirmationExpired() => self::Expired,
            $booking->hasDeparted() => self::Departed,
            default => self::Pending,
        };
    }

    /**
     * Why the guest can no longer change their address, null while they can.
     */
    public function refusal(): ?string
    {
        return match ($this) {
            self::Pending => null,
            self::Confirmed => __('This booking is already confirmed.'),
            self::Expired => __('The time to confirm has passed and your seats were released. You can book again.'),
            self::Cancelled => __('This booking was cancelled. You can book again.'),
            self::TripCancelled => __('This trip was cancelled. You can book another one.'),
            self::Departed => __('This trip has already departed. You can book another one.'),
        };
    }
}
