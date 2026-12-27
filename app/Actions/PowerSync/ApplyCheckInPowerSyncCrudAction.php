<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\CheckIns\CheckInPatchData;
use App\Data\PowerSync\CheckIns\CheckInPutData;
use App\Models\CheckIn;
use App\Models\Voyage;
use App\PowerSync\DeletedRows;
use App\PowerSync\PowerSyncCrudType;
use App\Support\Bookings\BoardedBooking;
use App\Support\Bookings\BookingLock;
use App\Support\Voyages\ArrivedManifest;
use App\Support\Voyages\VoyageProgramResolver;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<CheckInPutData, CheckInPatchData>
 */
final class ApplyCheckInPowerSyncCrudAction extends PowerSyncCrudAction
{
    protected function tableName(): string
    {
        return 'check_ins';
    }

    protected function putDataClass(): string
    {
        return CheckInPutData::class;
    }

    protected function patchDataClass(): string
    {
        return CheckInPatchData::class;
    }

    /**
     * The check-in stays while someone is on it: another device boarded them since, or their own removal was refused,
     * which staff are told already.
     */
    protected function applyDelete(string $id, string $userId): void
    {
        $seen = CheckIn::query()->whereKey($id)->first();

        if ($seen === null) {
            return;
        }

        $voyage = $this->existingVoyageOrFail($seen->voyage_id);
        VoyageProgramResolver::assertProgramManaged($voyage, $userId);
        BookingLock::acquire($seen->booking_id, $voyage->trip_id);

        // Read under the lock: another device may be boarding the same booking.
        $checkIn = CheckIn::query()->whereKey($id)->first();

        if ($checkIn === null || $checkIn->isInUse()) {
            return;
        }

        $this->assertCanChange($checkIn, $this->existingVoyageOrFail($checkIn->voyage_id), $userId);

        $checkIn->delete();
    }

    /**
     * @param  CheckInPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = CheckIn::query()->whereKey($id)->first();

        $bookingId = $dto->booking_id instanceof Optional
            ? ($existing->booking_id ?? null)
            : $dto->booking_id;
        $voyageId = $dto->voyage_id instanceof Optional
            ? ($existing->voyage_id ?? null)
            : $dto->voyage_id;

        if ($bookingId === null || $voyageId === null) {
            throw ValidationException::withMessages([
                'data' => __('Check-in requires a booking and departure.'),
            ]);
        }

        $voyage = Voyage::query()->whereKey($voyageId)->first();

        if ($voyage === null) {
            throw ValidationException::withMessages([
                'voyage_id' => __('The selected departure is invalid.'),
            ]);
        }

        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        if ($existing !== null) {
            $this->assertProgramUnchanged($this->existingVoyageOrFail($existing->voyage_id)->program_id, $voyage->program_id);
        }

        // The booking moved to another trip while the device was offline. Its check-in is for that trip:
        // the passengers are kept without one.
        if (BoardedBooking::lock($bookingId, $voyage)->trip_id !== $voyage->trip_id) {
            return;
        }

        // Read under the lock: another device may be boarding the rest of the group.
        $checkIn = CheckIn::query()->firstOrNew(['id' => $id]);

        // Sent again, or for a guest boarded again: their passenger then brings it back.
        if (! $checkIn->exists && DeletedRows::has(PowerSyncCrudType::CheckIns, $id)) {
            return;
        }

        $this->assertUniqueBookingCheckIn($bookingId, $id);

        $checkIn->fill([
            'booking_id' => $bookingId,
            'voyage_id' => $voyageId,
            'notes' => $dto->notes instanceof Optional ? $checkIn->notes : $dto->notes,
        ]);

        if ($checkIn->exists && $checkIn->isDirty()) {
            $this->assertCanChange($checkIn, $this->existingVoyageOrFail($checkIn->getOriginal('voyage_id')), $userId);
            $this->assertCanChange($checkIn, $voyage, $userId);
        }

        $checkIn->save();
    }

    /**
     * @param  CheckInPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $checkIn = CheckIn::query()->whereKey($id)->firstOrFail();

        $voyage = Voyage::query()->whereKey($checkIn->voyage_id)->first();

        if ($voyage === null) {
            return;
        }

        $this->assertCanChange($checkIn, $voyage, $userId);

        if (! ($patch->voyage_id instanceof Optional) && $patch->voyage_id !== null) {
            $nextVoyage = Voyage::query()->whereKey($patch->voyage_id)->first();

            if ($nextVoyage === null) {
                throw ValidationException::withMessages([
                    'voyage_id' => __('The selected departure is invalid.'),
                ]);
            }

            $this->assertProgramUnchanged($voyage->program_id, $nextVoyage->program_id);
            $this->assertCanChange($checkIn, $nextVoyage, $userId);
            $checkIn->voyage_id = $patch->voyage_id;
            $voyage = $nextVoyage;
        }

        if (! ($patch->booking_id instanceof Optional)) {
            if ($patch->booking_id === null) {
                throw ValidationException::withMessages([
                    'booking_id' => __('Check-in requires a booking.'),
                ]);
            }

            if (BoardedBooking::lock($patch->booking_id, $voyage)->trip_id !== $voyage->trip_id) {
                throw ValidationException::withMessages([
                    'booking_id' => __('The booking must belong to the same trip as this departure.'),
                ]);
            }

            $this->assertUniqueBookingCheckIn($patch->booking_id, $id);
            $checkIn->booking_id = $patch->booking_id;
        }

        if (! ($patch->notes instanceof Optional)) {
            $checkIn->notes = $patch->notes;
        }

        $checkIn->save();
    }

    private function assertCanChange(CheckIn $checkIn, Voyage $voyage, string $userId): void
    {
        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        if (ArrivedManifest::isClosedFor($voyage, $checkIn)) {
            throw ValidationException::withMessages([
                'voyage' => __('Check-ins cannot be changed after the departure has arrived.'),
            ]);
        }
    }

    private function assertUniqueBookingCheckIn(string $bookingId, string $checkInId): void
    {
        $existing = CheckIn::query()
            ->where('booking_id', $bookingId)
            ->whereKeyNot($checkInId)
            ->first();

        if ($existing !== null) {
            throw ValidationException::withMessages([
                'booking_id' => __('This booking is already checked in.'),
            ]);
        }
    }
}
