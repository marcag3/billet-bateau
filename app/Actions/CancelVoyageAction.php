<?php

namespace App\Actions;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Trip;
use App\Models\Voyage;
use App\Support\Voyages\VoyageProgramResolver;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Lorisleiva\Actions\Concerns\AsAction;

final class CancelVoyageAction
{
    use AsAction;

    /**
     * Whoever had boarded stays on the manifest. The guests read the reason in their email. A trip that is
     * already cancelled keeps its own.
     */
    public function handle(
        Voyage $voyage,
        string $userId,
        bool $createdForTripCancellation = false,
        ?string $reason = null,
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

        DB::transaction(function () use ($voyage, $tripId, $userId, $createdForTripCancellation, $reason): void {
            // Bookings are made, moved and cancelled under this lock: none can join or leave the trip meanwhile.
            Trip::query()->whereKey($tripId)->lockForUpdate()->first();

            $bookings = Booking::query()
                ->where('trip_id', $tripId)
                ->with(SendTripCancellationNotificationAction::RELATIONS)
                ->get();

            $voyage->cancelled_from_status = $createdForTripCancellation
                ? null
                : $voyage->status->value;
            $voyage->cancellation_reason = Str::squish((string) $reason) ?: null;

            foreach ($bookings as $booking) {
                CancelBookingWithTripAction::run($booking, $voyage);
                SendTripCancellationNotificationAction::run($booking);
            }

            $voyage->status = VoyageStatus::Cancelled;
            $voyage->user_id ??= $userId;
            $voyage->save();
        });

        return $voyage->fresh() ?? $voyage;
    }
}
