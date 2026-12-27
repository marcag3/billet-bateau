<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\Passengers\PassengerPatchData;
use App\Data\PowerSync\Passengers\PassengerPutData;
use App\Enums\VoyageStatus;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Passenger;
use App\Models\Voyage;
use App\PowerSync\DeletedRows;
use App\PowerSync\PowerSyncCrudType;
use App\PowerSync\UploadWarnings;
use App\Support\Bookings\BoardedBooking;
use App\Support\Bookings\BookingLock;
use App\Support\Trips\TripSeatOccupancy;
use App\Support\Voyages\ArrivedManifest;
use App\Support\Voyages\VoyageProgramResolver;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<PassengerPutData, PassengerPatchData>
 */
final class ApplyPassengerPowerSyncCrudAction extends PowerSyncCrudAction
{
    public function __construct(private readonly UploadWarnings $uploadWarnings) {}

    protected function tableName(): string
    {
        return 'passengers';
    }

    protected function putDataClass(): string
    {
        return PassengerPutData::class;
    }

    protected function patchDataClass(): string
    {
        return PassengerPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $passenger = Passenger::query()->whereKey($id)->first();

        if ($passenger === null) {
            return;
        }

        $voyage = $this->existingVoyageOrFail($passenger->voyage_id);
        $this->assertCanChange($passenger, $voyage, $userId);

        if ($passenger->booking_id === null) {
            $passenger->delete();

            return;
        }

        BookingLock::acquire($passenger->booking_id, $voyage->trip_id);
        $passenger->delete();
        $this->deleteUnusedCheckIn($passenger->booking_id);
    }

    /**
     * The device deletes the check-in with the last passenger that it knows of. Two devices offline that each take one
     * off may both leave it, or the first may ask too early.
     */
    private function deleteUnusedCheckIn(string $bookingId): void
    {
        $checkIn = CheckIn::query()->where('booking_id', $bookingId)->first();

        if ($checkIn !== null
            && ! $checkIn->isInUse()
            && ! ArrivedManifest::isClosedFor($this->existingVoyageOrFail($checkIn->voyage_id), $checkIn)) {
            $checkIn->delete();
        }
    }

    /**
     * @param  PassengerPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $voyageId = $dto->voyage_id instanceof Optional ? null : $dto->voyage_id;
        $name = $dto->name instanceof Optional ? null : $dto->name;

        if ($voyageId === null || $name === null || trim($name) === '') {
            throw ValidationException::withMessages([
                'data' => __('Passenger voyage and name are required.'),
            ]);
        }

        $voyage = Voyage::query()->whereKey($voyageId)->first();

        if ($voyage === null) {
            throw ValidationException::withMessages([
                'voyage_id' => __('The selected departure is invalid.'),
            ]);
        }

        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        $existing = Passenger::query()->whereKey($id)->first();
        if ($existing !== null) {
            $this->assertProgramUnchanged($this->existingVoyageOrFail($existing->voyage_id)->program_id, $voyage->program_id);
        } elseif (DeletedRows::has(PowerSyncCrudType::Passengers, $id)) {
            return;
        }

        $bookingId = $dto->booking_id instanceof Optional ? null : $dto->booking_id;
        $keptBookingId = $this->resolveBookingId($bookingId, $voyage);
        $hasLostBooking = $bookingId !== null && $keptBookingId === null;

        if ($existing === null && $keptBookingId !== null && $this->isOnManifest($dto, trim($name), $voyage)) {
            return;
        }

        $bookingTicketId = $this->resolveBookingTicketId(
            $hasLostBooking || $dto->booking_ticket_id instanceof Optional ? null : $dto->booking_ticket_id,
            $keptBookingId,
            $id,
        );

        $checkInId = $this->resolveCheckInId(
            $dto->check_in_id instanceof Optional ? null : $dto->check_in_id,
            $keptBookingId,
            $voyage,
        );

        $passenger = Passenger::query()->firstOrNew(['id' => $id]);

        // Another device took them off since the first read.
        if ($existing !== null && ! $passenger->exists) {
            return;
        }

        $passenger->fill([
            'voyage_id' => $voyageId,
            'name' => trim($name),
            'booking_id' => $keptBookingId,
            'booking_ticket_id' => $bookingTicketId,
            'check_in_id' => $checkInId,
            'notes' => $dto->notes instanceof Optional ? null : $dto->notes,
        ]);

        if ($passenger->exists && $passenger->isDirty()) {
            $this->assertCanChange($passenger, $this->existingVoyageOrFail($passenger->getOriginal('voyage_id')), $userId);
            $this->assertCanChange($passenger, $voyage, $userId);
        }

        $passenger->save();

        $this->warnAboutDeparture($voyage, $passenger);
    }

    /**
     * @param  PassengerPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $passenger = Passenger::query()->whereKey($id)->firstOrFail();

        $voyage = Voyage::query()->whereKey($passenger->voyage_id)->first();

        if ($voyage === null) {
            return;
        }

        $this->assertCanChange($passenger, $voyage, $userId);

        if (! ($patch->voyage_id instanceof Optional) && $patch->voyage_id !== null) {
            $nextVoyage = Voyage::query()->whereKey($patch->voyage_id)->first();

            if ($nextVoyage === null) {
                throw ValidationException::withMessages([
                    'voyage_id' => __('The selected departure is invalid.'),
                ]);
            }

            $this->assertProgramUnchanged($voyage->program_id, $nextVoyage->program_id);
            $this->assertCanChange($passenger, $nextVoyage, $userId);
            $passenger->voyage_id = $patch->voyage_id;
            $voyage = $nextVoyage;
        }

        if (! ($patch->name instanceof Optional) && $patch->name !== null) {
            $passenger->name = trim($patch->name);
        }

        if (! ($patch->booking_id instanceof Optional)) {
            $passenger->booking_id = $this->resolveBookingId($patch->booking_id, $voyage);
        }

        if (! ($patch->booking_id instanceof Optional) && $passenger->booking_id === null) {
            $passenger->booking_ticket_id = null;
        } elseif (! ($patch->booking_ticket_id instanceof Optional)) {
            $passenger->booking_ticket_id = $this->resolveBookingTicketId(
                $patch->booking_ticket_id,
                $passenger->booking_id,
                $id,
            );
        }

        if (! ($patch->check_in_id instanceof Optional)) {
            $passenger->check_in_id = $this->resolveCheckInId($patch->check_in_id, $passenger->booking_id, $voyage);
        }

        if (! ($patch->notes instanceof Optional)) {
            $passenger->notes = $patch->notes;
        }

        $passenger->save();
    }

    private function assertCanChange(Passenger $passenger, Voyage $voyage, string $userId): void
    {
        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        if (ArrivedManifest::isClosedFor($voyage, $passenger)) {
            throw ValidationException::withMessages([
                'voyage' => __('Passengers cannot be changed after the departure has arrived.'),
            ]);
        }
    }

    /**
     * Two devices offline boarded the same guest: the first to sync put them on the manifest. Read under
     * the lock that `BoardedBooking` takes.
     */
    private function isOnManifest(PassengerPutData $dto, string $name, Voyage $voyage): bool
    {
        return is_string($dto->booking_ticket_id) && Passenger::query()
            ->where('booking_ticket_id', $dto->booking_ticket_id)
            ->where('name', $name)
            ->whereRelation('voyage', 'trip_id', $voyage->trip_id)
            ->exists();
    }

    /**
     * Resolves to null when the check-in is gone, was refused or is for another departure of the program:
     * the booking moved, or was checked in twice. The guest still boarded.
     */
    private function resolveCheckInId(?string $checkInId, ?string $bookingId, Voyage $voyage): ?string
    {
        if ($checkInId === null) {
            return null;
        }

        $checkIn = CheckIn::query()->whereKey($checkInId)->first();

        if ($checkIn === null) {
            return $this->restoreCheckIn($checkInId, $bookingId, $voyage) ? $checkInId : null;
        }

        if ($this->existingVoyageOrFail($checkIn->voyage_id)->program_id !== $voyage->program_id) {
            throw ValidationException::withMessages([
                'check_in_id' => __('The check-in must belong to this departure.'),
            ]);
        }

        return (string) $checkIn->voyage_id === (string) $voyage->getKey() ? $checkInId : null;
    }

    /**
     * Boarding a booking again gives its check-in the id of the one that was cancelled. The check-in alone looks
     * like a creation sent again, and is ignored: only a passenger who was not deleted tells them apart. Runs under
     * the lock that `BoardedBooking` takes.
     */
    private function restoreCheckIn(string $checkInId, ?string $bookingId, Voyage $voyage): bool
    {
        if ($bookingId === null
            || ! DeletedRows::has(PowerSyncCrudType::CheckIns, $checkInId)
            || CheckIn::query()->where('booking_id', $bookingId)->exists()) {
            return false;
        }

        CheckIn::query()->create(['id' => $checkInId, 'booking_id' => $bookingId, 'voyage_id' => $voyage->getKey()]);

        return true;
    }

    /**
     * Resolves to null when the ticket no longer exists (or was rejected for capacity): someone who
     * boarded must stay on the manifest even if their ticket did not make it to the server.
     */
    private function resolveBookingTicketId(?string $bookingTicketId, ?string $bookingId, string $passengerId): ?string
    {
        if ($bookingTicketId === null) {
            return null;
        }

        $bookingTicket = BookingTicket::query()->whereKey($bookingTicketId)->first();

        if ($bookingTicket === null) {
            $this->uploadWarnings->add(
                __('The ticket of this guest is no longer on the booking. They stay on the manifest without it.'),
            );

            return null;
        }

        if ((string) $bookingTicket->booking_id !== (string) $bookingId) {
            throw ValidationException::withMessages([
                'booking_ticket_id' => __('The ticket must belong to the same booking as this passenger.'),
            ]);
        }

        if (Passenger::query()->where('booking_ticket_id', $bookingTicketId)->whereKeyNot($passengerId)->exists()) {
            throw ValidationException::withMessages([
                'booking_ticket_id' => __('This ticket is already checked in.'),
            ]);
        }

        return $bookingTicketId;
    }

    /**
     * Resolves to null when the booking moved to another trip: its tickets and seats are over there.
     * A cancelled booking stays cancelled, but keeps whoever boarded with it.
     */
    private function resolveBookingId(?string $bookingId, Voyage $voyage): ?string
    {
        if ($bookingId === null) {
            return null;
        }

        $booking = BoardedBooking::lock($bookingId, $voyage);

        if ($booking->trip_id !== $voyage->trip_id) {
            $this->uploadWarnings->add(
                __('This booking had been moved to another trip. This guest stays on the manifest without it: change or cancel the booking if they no longer need it.'),
            );

            return null;
        }

        // Cancelled with its departure: the warning about the departure says it.
        if ($booking->trashed() && $voyage->status !== VoyageStatus::Cancelled) {
            $this->uploadWarnings->add(
                __('This booking had been cancelled. This guest stays on the manifest, and the booking stays cancelled.'),
            );
        }

        return $bookingId;
    }

    /**
     * A departure that was cancelled or has arrived keeps whoever a device offline boarded on it, rather
     * than losing track of them.
     */
    private function warnAboutDeparture(Voyage $voyage, Passenger $passenger): void
    {
        if ($voyage->status === VoyageStatus::Cancelled) {
            $this->uploadWarnings->add(
                __('This departure had been cancelled. This guest is on its manifest: check where they are.'),
            );

            return;
        }

        // Only for guests nobody expected any more: their seat may have been sold again.
        if (! $this->uploadWarnings->isEmpty()
            && $voyage->trip_id !== null
            && TripSeatOccupancy::isOverCapacity((string) $voyage->trip_id)) {
            $this->uploadWarnings->add(__('This trip now has more people than seats.'));
        }

        if (ArrivedManifest::wasAddedLate($voyage, $passenger)) {
            $this->uploadWarnings->add(
                __('This departure had already arrived. This guest was added to its manifest: check that they were on board.'),
            );
        }
    }
}
