<?php

namespace App\Actions;

use App\Data\Programs\PublicBookingCancelPreviewData;
use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Models\Trip;
use App\Notifications\BookingCancellationNotification;
use App\Support\AppLocale;
use App\Support\BookingMailFormatter;
use App\Support\Bookings\GuestBookingLock;
use App\Support\ProgramAddress;
use App\Support\ProgramTimezone;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;

final class CancelPublicBookingAction
{
    /**
     * What {@see self::cancellationBlockReason()} and {@see self::toPreviewData()} read.
     *
     * @var list<string>
     */
    public const array PREVIEW_RELATIONS = [
        'program:id,name,slug,is_active,end_date,email_signature,line_1,line_2,city,postal_code,country,timezone',
        'trip:id,scheduled_departure_at,product_id,ticket_setup',
        'trip.product:id,name,description,banner_object_key,boat_type_id,water_route_id',
        'trip.product.boatType:id,banner_object_key',
        'trip.voyages:id,trip_id,status',
        'checkIn:id,booking_id',
        'passengers:id,booking_id',
        'bookingTickets.ticketType',
    ];

    public static function hashToken(string $token): string
    {
        return hash('sha256', $token);
    }

    /**
     * @return array{valid: bool, reason?: string, data?: PublicBookingCancelPreviewData}
     */
    public function preview(string $token): array
    {
        $booking = $this->resolveBooking($token);

        if ($booking === null) {
            return [
                'valid' => false,
                'reason' => 'invalid',
            ];
        }

        $blockReason = $this->cancellationBlockReason($booking);
        if ($blockReason !== null) {
            return [
                'valid' => false,
                'reason' => $blockReason,
            ];
        }

        return [
            'valid' => true,
            'data' => $this->toPreviewData($booking),
        ];
    }

    /**
     * @throws ValidationException
     */
    public function cancel(string $token): PublicBookingCancelPreviewData
    {
        $booking = $this->resolveBooking($token);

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
    public function cancelBooking(Booking $booking, string $errorKey): PublicBookingCancelPreviewData
    {
        $cancelled = DB::transaction(function () use ($booking, $errorKey): Booking {
            $locked = GuestBookingLock::acquire($booking, $errorKey)->load(self::PREVIEW_RELATIONS);

            $blockReason = $this->cancellationBlockReason($locked);
            if ($blockReason !== null) {
                throw ValidationException::withMessages([
                    $errorKey => [$this->blockReasonMessage($blockReason)],
                ]);
            }

            $locked->update(['cancelled_by' => BookingCancelledBy::Customer]);
            $locked->delete();

            return $locked;
        });

        Notification::route('mail', $cancelled->contact_email)
            ->notify((new BookingCancellationNotification($cancelled))->locale(AppLocale::normalize($cancelled->contact_locale)));

        return $this->toPreviewData($cancelled);
    }

    public function resolveBooking(string $token): ?Booking
    {
        if (strlen($token) !== 64 || preg_match('/^[A-Za-z0-9]{64}$/', $token) !== 1) {
            return null;
        }

        return Booking::query()
            ->where('cancel_token_hash', self::hashToken($token))
            ->with(self::PREVIEW_RELATIONS)
            ->first();
    }

    /**
     * Why the guest can no longer change or cancel the booking, null while they can.
     */
    public function cancellationBlockReason(Booking $booking): ?string
    {
        $trip = $booking->trip;

        if ($trip === null || $trip->scheduled_departure_at->isPast()) {
            return 'past_departure';
        }

        if ($booking->checkIn !== null || $booking->passengers->isNotEmpty()) {
            return 'checked_in';
        }

        $blockingStatuses = array_map(
            static fn ($status): string => $status->value,
            Trip::voyageStatusesBlockingPublicBooking(),
        );

        if ($trip->voyages->contains(
            static fn ($voyage): bool => in_array($voyage->status->value, $blockingStatuses, true),
        )) {
            return 'voyage_started';
        }

        // Even one seat given away: the guest did not come in time, and the dock counts them as absent.
        if ($booking->bookingTickets->contains(static fn ($ticket): bool => $ticket->released_at !== null)) {
            return 'seat_released';
        }

        return null;
    }

    /**
     * @throws ValidationException
     */
    public function assertGuestCanChange(Booking $booking): void
    {
        if ($this->cancellationBlockReason($booking) !== null) {
            throw ValidationException::withMessages([
                'booking' => [__('This booking can no longer be changed.')],
            ]);
        }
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

    public function toPreviewData(Booking $booking): PublicBookingCancelPreviewData
    {
        $departure = $booking->trip?->scheduled_departure_at;
        $product = $booking->trip?->product;
        $boatType = $product?->relationLoaded('boatType') ? $product->boatType : null;

        return new PublicBookingCancelPreviewData(
            id: (string) $booking->getKey(),
            program_name: $booking->program->name ?? __('Program'),
            program_slug: $booking->program?->isPublished() === true ? $booking->program->slug : null,
            contact_name: (string) ($booking->contact_name ?? ''),
            departure_at: $departure !== null
                ? $departure->toIso8601String()
                : '',
            timezone: ProgramTimezone::resolve($booking->program),
            ticket_summary: BookingMailFormatter::formatTicketSummary($booking),
            product_name: $product?->name,
            product_description: $product?->description,
            product_banner_url: $product?->getImageUrl('banner'),
            boat_type_banner_url: $boatType?->getImageUrl('banner'),
            address: ProgramAddress::format($booking->program),
            map_url: ProgramAddress::mapUrl($booking->program),
            attendance_confirmed: $booking->attendance_confirmed_at !== null,
        );
    }
}
