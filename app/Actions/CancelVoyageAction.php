<?php

namespace App\Actions;

use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Trip;
use App\Models\Voyage;
use App\Notifications\BookingCancellationNotification;
use App\Support\AppLocale;
use App\Support\Voyages\VoyageProgramResolver;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;
use Lorisleiva\Actions\Concerns\AsAction;

final class CancelVoyageAction
{
    use AsAction;

    /**
     * @param  bool  $keepsManifest  For staff who did not know that someone had boarded.
     */
    public function handle(
        Voyage $voyage,
        string $userId,
        bool $createdForTripCancellation = false,
        bool $keepsManifest = false,
    ): Voyage {
        $voyage = Voyage::query()->whereKey($voyage->getKey())->firstOrFail();

        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        if ($voyage->status === VoyageStatus::Cancelled) {
            return $voyage;
        }

        if (
            $voyage->status === VoyageStatus::Underway
            || $voyage->status === VoyageStatus::Completed
        ) {
            throw ValidationException::withMessages([
                'voyage' => __('This trip cannot be cancelled after departure.'),
            ]);
        }

        $tripId = $voyage->trip_id !== null ? (string) $voyage->trip_id : null;

        if ($tripId === null) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure is not linked to a trip and cannot be cancelled.'),
            ]);
        }

        DB::transaction(function () use ($voyage, $tripId, $userId, $createdForTripCancellation, $keepsManifest): void {
            // Guests book, move and cancel under this lock: none can join or leave the trip meanwhile.
            Trip::query()->whereKey($tripId)->lockForUpdate()->first();

            $bookings = Booking::query()
                ->where('trip_id', $tripId)
                ->with([
                    'program:id,name,email_signature,timezone',
                    'trip:id,scheduled_departure_at,product_id',
                    'trip.product:id,name,description,banner_object_key,boat_type_id',
                    'trip.product.boatType:id,banner_object_key',
                    'bookingTickets.ticketType:id,title',
                ])
                ->get();

            $voyage->cancelled_from_status = $createdForTripCancellation
                ? null
                : $voyage->status->value;

            foreach ($bookings as $booking) {
                $locale = AppLocale::normalize($booking->contact_locale);
                $contactEmail = $booking->contact_email;

                $booking->cancelled_by = BookingCancelledBy::Staff;
                $booking->cancelled_by_voyage_id = $voyage->getKey();
                $booking->save();
                $booking->delete();

                if ($booking->isConfirmationExpired()) {
                    continue;
                }

                Notification::route('mail', $contactEmail)
                    ->notify((new BookingCancellationNotification($booking))->locale($locale));
            }

            if (! $keepsManifest) {
                $voyage->passengers()->delete();
            }

            $voyage->status = VoyageStatus::Cancelled;
            $voyage->user_id ??= $userId;
            $voyage->save();
        });

        return $voyage->fresh() ?? $voyage;
    }
}
