<?php

namespace App\Actions;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Trip;
use App\Models\Voyage;
use App\Notifications\BookingReactivationNotification;
use App\Support\AppLocale;
use App\Support\Voyages\VoyageProgramResolver;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;
use Lorisleiva\Actions\Concerns\AsAction;

final class UncancelVoyageAction
{
    use AsAction;

    public function handle(Voyage $voyage, string $userId): Voyage
    {
        $voyage = Voyage::query()->whereKey($voyage->getKey())->firstOrFail();

        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        if ($voyage->status !== VoyageStatus::Cancelled) {
            throw ValidationException::withMessages([
                'voyage' => __('Only a cancelled departure can be uncancelled.'),
            ]);
        }

        $trip = $voyage->trip;

        if ($trip === null) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure is not linked to a trip and cannot be uncancelled.'),
            ]);
        }

        if (! $trip->isRestorable()) {
            throw ValidationException::withMessages([
                'voyage' => __('The day of this trip is over: it can no longer be uncancelled.'),
            ]);
        }

        $createdForTripCancellation = $voyage->cancelled_from_status === null;

        $bookingsToRestore = DB::transaction(function () use ($voyage, $trip, $createdForTripCancellation, $userId): Collection {
            // A sale made offline may be cancelled with the trip until this lock.
            Trip::query()->whereKey($trip->getKey())->lockForUpdate()->first(['id']);

            $bookingsToRestore = Booking::onlyTrashed()
                ->where('cancelled_by_voyage_id', $voyage->getKey())
                ->with([
                    'program:id,name,email_signature,line_1,line_2,city,postal_code,country,timezone',
                    'trip:id,scheduled_departure_at,product_id',
                    'trip.product:id,name,description,banner_object_key,boat_type_id',
                    'trip.product.boatType:id,banner_object_key',
                    'bookingTickets.ticketType:id,title',
                ])
                ->get();

            foreach ($bookingsToRestore as $booking) {
                $booking->cancelled_by = null;
                $booking->cancelled_by_voyage_id = null;
                $booking->restartDepartureFollowUp();
                $booking->restore();
            }

            // Another device may have boarded someone on it since: they stay on the manifest.
            if ($createdForTripCancellation && $voyage->passengers()->doesntExist()) {
                $voyage->delete();

                return $bookingsToRestore;
            }

            $restoredStatus = VoyageStatus::tryFrom((string) $voyage->cancelled_from_status)
                ?? VoyageStatus::Ready;

            if (
                $restoredStatus !== VoyageStatus::Draft
                && $restoredStatus !== VoyageStatus::Ready
            ) {
                $restoredStatus = VoyageStatus::Ready;
            }

            $voyage->status = $restoredStatus;
            $voyage->cancelled_from_status = null;
            $voyage->cancellation_reason = null;
            $voyage->user_id ??= $userId;
            $voyage->save();

            return $bookingsToRestore;
        });

        foreach ($bookingsToRestore as $booking) {
            $contactEmail = $booking->contact_email;

            if ($contactEmail === null || trim($contactEmail) === '' || $booking->isConfirmationExpired()) {
                continue;
            }

            $locale = AppLocale::normalize($booking->contact_locale);

            Notification::route('mail', $contactEmail)
                ->notify((new BookingReactivationNotification($booking))->locale($locale));
        }

        return $voyage->fresh() ?? $voyage;
    }
}
