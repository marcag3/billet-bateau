<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Data\PowerSync\Voyages\VoyagePutData;
use App\Data\PowerSync\Voyages\VoyagePutPayloadResolver;
use App\Data\PowerSync\Voyages\VoyageResolvedPutData;
use App\Enums\VoyageStatus;
use App\Models\Trip;
use App\Models\Voyage;
use App\Models\WaterRoute;
use App\PowerSync\UploadWarnings;
use App\Support\Voyages\VoyageAlias;
use App\Support\Voyages\VoyageCreation;
use App\Support\Voyages\VoyageLifecycle;
use App\Support\Voyages\VoyageProgramResolver;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<VoyagePutData, VoyagePatchData>
 */
final class ApplyVoyagePowerSyncCrudAction extends PowerSyncCrudAction
{
    public function __construct(
        private readonly UploadWarnings $uploadWarnings,
        private readonly VoyageLifecycle $lifecycle,
    ) {}

    protected function tableName(): string
    {
        return 'voyages';
    }

    protected function putDataClass(): string
    {
        return VoyagePutData::class;
    }

    protected function patchDataClass(): string
    {
        return VoyagePatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $voyage = Voyage::query()->whereKey($id)->first();

        if ($voyage === null) {
            return;
        }

        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        $this->lifecycle->delete($voyage);
    }

    /**
     * @param  VoyagePutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = Voyage::query()->whereKey($id)->first();
        $merged = VoyagePutPayloadResolver::resolve($dto, $existing);
        $merged['program_id'] = $this->resolveProgramId(
            $merged['program_id'] ?? null,
            $merged['trip_id'] ?? null,
            (string) ($merged['water_route_id'] ?? ''),
        );
        $resolved = VoyageResolvedPutData::validateAndCreate($merged);

        $this->assertTripAndRouteBelongToProgram(
            $resolved->trip_id,
            $resolved->water_route_id,
            $resolved->program_id,
        );

        VoyageProgramResolver::assertProgramManagedById($resolved->program_id, $userId);

        $status = VoyageStatus::from($resolved->status);
        $departure = $this->existingDeparture($id, $resolved->trip_id);
        $creationId = $resolved->trip_id === null || $dto->creation_id instanceof Optional ? null : $dto->creation_id;
        $isSentAgain = $creationId !== null && VoyageCreation::find($creationId, (string) $resolved->trip_id) !== null;

        if ($departure !== null) {
            VoyageProgramResolver::assertProgramManaged($departure, $userId);

            // Applied before, and staff may have changed the departure since. A cancellation gives its warning again.
            if ($isSentAgain && $departure->status !== VoyageStatus::Cancelled) {
                return;
            }

            $this->joinExistingDeparture($departure, $status, $this->cancellationReason($dto));
            $this->rememberCreation($creationId, $id, $resolved, null);

            return;
        }

        // `DepartureReplay` found the departure, which another device has just deleted.
        if ($isSentAgain) {
            return;
        }

        $isCreatedAsIs = $status === VoyageStatus::Draft || $status === VoyageStatus::Ready;

        $voyage = Voyage::query()->create([
            'id' => $id,
            'program_id' => $resolved->program_id,
            'user_id' => $userId,
            'trip_id' => $resolved->trip_id,
            'water_route_id' => $resolved->water_route_id,
            'scheduled_departure_at' => $resolved->scheduled_departure_at,
            'started_at' => $dto->started_at instanceof Optional ? null : $dto->started_at,
            'arrived_at' => $dto->arrived_at instanceof Optional ? null : $dto->arrived_at,
            'status' => $isCreatedAsIs ? $status : VoyageStatus::Draft,
        ]);
        $this->rememberCreation($creationId, $id, $resolved, $voyage);

        if ($status === VoyageStatus::Cancelled) {
            $this->lifecycle->cancel($voyage, $this->cancellationReason($dto), isCreatedForIt: true);
        } elseif (! $isCreatedAsIs) {
            $this->lifecycle->change($voyage, new VoyagePatchData(status: $status->value));
        }
    }

    private function rememberCreation(?string $creationId, string $id, VoyageResolvedPutData $resolved, ?Voyage $created): void
    {
        if ($creationId !== null && $resolved->trip_id !== null) {
            VoyageCreation::remember($creationId, $id, $resolved->trip_id, $resolved->water_route_id, $created);
        }
    }

    /**
     * The departure a device creates may exist already: it is sent again, or another device created it.
     * The trip stays locked, so that two devices syncing at once do not both create it.
     *
     * @throws ValidationException
     */
    private function existingDeparture(string $id, ?string $tripId): ?Voyage
    {
        $trip = $tripId === null ? null : Trip::query()->whereKey($tripId)->lockForUpdate()->first();
        $voyage = Voyage::query()->whereKey($id)->first();

        if ($voyage !== null) {
            return $voyage;
        }

        // Devices give a departure the id of its trip. Taken by another one, that trip could not depart.
        if ($id !== $tripId && Trip::query()->whereKey($id)->exists()) {
            throw ValidationException::withMessages([
                'trip_id' => __('The selected departure is invalid.'),
            ]);
        }

        $departure = $trip?->currentVoyage();

        if ($departure !== null) {
            VoyageAlias::remember($id, $departure);
        }

        return $departure;
    }

    /**
     * The device did not know what happened to the departure since, so it never sets it back. Only a
     * cancellation applies, and warns about whoever boarded meanwhile: its dialog could not count them.
     */
    private function joinExistingDeparture(
        Voyage $departure,
        VoyageStatus $status,
        ?string $cancellationReason,
    ): void {
        if ($status === VoyageStatus::Ready && $departure->status === VoyageStatus::Draft) {
            $this->lifecycle->change($departure, new VoyagePatchData(status: $status->value));
        }

        if ($status !== VoyageStatus::Cancelled) {
            return;
        }

        $this->lifecycle->cancel($departure, $cancellationReason);

        if ($departure->passengers()->exists()) {
            $this->uploadWarnings->add(
                __('Guests had boarded this departure from another device. They stay on its manifest: check where they are.'),
            );
        }
    }

    /**
     * @param  VoyagePatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $voyage = Voyage::query()->whereKey($id)->firstOrFail();

        VoyageProgramResolver::assertProgramManaged($voyage, $userId);

        $this->lifecycle->change($voyage, $patch, fn () => $this->fillOtherColumns($voyage, $patch));
    }

    /**
     * @throws ValidationException
     */
    private function fillOtherColumns(Voyage $voyage, VoyagePatchData $patch): void
    {
        if (! ($patch->trip_id instanceof Optional)) {
            $voyage->trip_id = $patch->trip_id;
        }

        if (! ($patch->water_route_id instanceof Optional)) {
            $voyage->water_route_id = $patch->water_route_id;
        }

        if (! ($patch->scheduled_departure_at instanceof Optional)) {
            $voyage->scheduled_departure_at = $patch->scheduled_departure_at;
        }

        if (
            ! ($patch->trip_id instanceof Optional)
            || ! ($patch->water_route_id instanceof Optional)
            || ! ($patch->program_id instanceof Optional)
        ) {
            $this->assertProgramUnchanged($voyage->program_id, $this->resolveProgramId(
                ! ($patch->program_id instanceof Optional) ? $patch->program_id : (string) $voyage->program_id,
                $voyage->trip_id !== null ? (string) $voyage->trip_id : null,
                (string) $voyage->water_route_id,
            ));
        }

        $this->assertTripAndRouteBelongToProgram(
            $voyage->trip_id !== null ? (string) $voyage->trip_id : null,
            (string) $voyage->water_route_id,
            (string) $voyage->program_id,
        );
    }

    /**
     * Only a cancellation that applies saves it. Devices that queued theirs before the field existed leave it out.
     */
    private function cancellationReason(VoyagePutData $data): ?string
    {
        return $data->cancellation_reason instanceof Optional ? null : $data->cancellation_reason;
    }

    private function resolveProgramId(
        ?string $programIdFromClient,
        ?string $tripId,
        string $waterRouteId,
    ): string {
        $derived = $this->programIdForTripAndRoute($tripId, $waterRouteId);

        if ($derived === null) {
            throw ValidationException::withMessages([
                'program_id' => __('Could not resolve the program for this departure.'),
            ]);
        }

        if (
            $programIdFromClient !== null
            && $programIdFromClient !== ''
            && $programIdFromClient !== $derived
        ) {
            throw ValidationException::withMessages([
                'program_id' => __('The program does not match the trip and water route.'),
            ]);
        }

        return $derived;
    }

    private function assertTripAndRouteBelongToProgram(
        ?string $tripId,
        string $waterRouteId,
        string $programId,
    ): void {
        $derived = $this->programIdForTripAndRoute($tripId, $waterRouteId);

        if ($derived === null || $derived !== $programId) {
            throw ValidationException::withMessages([
                'program_id' => __('The program does not match the trip and water route.'),
            ]);
        }
    }

    private function programIdForTripAndRoute(?string $tripId, string $waterRouteId): ?string
    {
        $route = WaterRoute::query()->whereKey($waterRouteId)->first();

        if ($route === null) {
            return null;
        }

        if ($tripId === null) {
            return (string) $route->program_id;
        }

        $trip = Trip::query()->whereKey($tripId)->first();

        if ($trip === null) {
            return null;
        }

        if ((string) $trip->program_id !== (string) $route->program_id) {
            throw ValidationException::withMessages([
                'water_route_id' => __('The water route must belong to the same program as the trip.'),
            ]);
        }

        return (string) $trip->program_id;
    }
}
