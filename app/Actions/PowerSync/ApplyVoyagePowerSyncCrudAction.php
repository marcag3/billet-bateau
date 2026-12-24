<?php

namespace App\Actions\PowerSync;

use App\Actions\CancelVoyageAction;
use App\Actions\MarkVoyageArrivedAction;
use App\Actions\RevertVoyageArrivalAction;
use App\Actions\RevertVoyageDepartureAction;
use App\Actions\StartVoyageAction;
use App\Actions\UncancelVoyageAction;
use App\Data\PowerSync\Voyages\VoyagePatchData;
use App\Data\PowerSync\Voyages\VoyagePutData;
use App\Data\PowerSync\Voyages\VoyagePutPayloadResolver;
use App\Data\PowerSync\Voyages\VoyageResolvedPutData;
use App\Enums\VoyageStatus;
use App\Models\Trip;
use App\Models\Voyage;
use App\Models\WaterRoute;
use App\Support\Voyages\VoyageProgramResolver;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Support\Arr;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * @extends PowerSyncCrudAction<VoyagePutData, VoyagePatchData>
 */
final class ApplyVoyagePowerSyncCrudAction extends PowerSyncCrudAction
{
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

        if ($voyage->status === VoyageStatus::Underway || $voyage->status === VoyageStatus::Completed) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure cannot be deleted while underway or completed.'),
            ]);
        }

        $voyage->delete();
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

        if ($existing !== null) {
            VoyageProgramResolver::assertProgramManaged($existing, $userId);

            // Sent again: a device only creates a departure once. It has started, arrived or been
            // cancelled since, and must not go back.
            if ($this->isLifecycleTransitionStatus($existing->status)) {
                return;
            }
        }

        $persistedStatus = $this->persistedStatusBeforeTransition($status, $existing?->status);

        $voyage = Voyage::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $resolved->program_id,
                'user_id' => $userId,
                'trip_id' => $resolved->trip_id,
                'water_route_id' => $resolved->water_route_id,
                'scheduled_departure_at' => $resolved->scheduled_departure_at,
                'status' => $persistedStatus,
            ],
        );

        if (! ($dto->started_at instanceof Optional)) {
            $voyage->started_at = $this->patchTimestamp($dto->started_at);
        }

        if (! ($dto->arrived_at instanceof Optional)) {
            $voyage->arrived_at = $this->patchTimestamp($dto->arrived_at);
        }

        $this->assertRequiredLifecycleTimestamps($voyage, $status);
        $voyage->save();

        if ($status !== $persistedStatus) {
            $this->applyStatusTransition(
                $voyage->fresh() ?? $voyage,
                $status,
                $userId,
                createdForTripCancellation: $existing === null && $status === VoyageStatus::Cancelled,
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

        if ($voyage->status === VoyageStatus::Completed && ! $this->revertsArrival($patch)) {
            if ($this->isAlreadyApplied($patch, $voyage)) {
                return;
            }

            throw ValidationException::withMessages([
                'voyage' => __('A completed departure cannot be modified.'),
            ]);
        }

        if (! ($patch->trip_id instanceof Optional)) {
            $voyage->trip_id = $patch->trip_id;
        }

        if (! ($patch->water_route_id instanceof Optional)) {
            $voyage->water_route_id = $patch->water_route_id;
        }

        if (! ($patch->scheduled_departure_at instanceof Optional)) {
            $voyage->scheduled_departure_at = $patch->scheduled_departure_at;
        }

        if (! ($patch->started_at instanceof Optional)) {
            $voyage->started_at = $this->patchTimestamp($patch->started_at);
        }

        if (! ($patch->arrived_at instanceof Optional)) {
            $voyage->arrived_at = $this->patchTimestamp($patch->arrived_at);
        }

        if (
            ! ($patch->trip_id instanceof Optional)
            || ! ($patch->water_route_id instanceof Optional)
            || ! ($patch->program_id instanceof Optional)
        ) {
            $voyage->program_id = $this->resolveProgramId(
                ! ($patch->program_id instanceof Optional) ? $patch->program_id : (string) $voyage->program_id,
                $voyage->trip_id !== null ? (string) $voyage->trip_id : null,
                (string) $voyage->water_route_id,
            );
        }

        $this->assertTripAndRouteBelongToProgram(
            $voyage->trip_id !== null ? (string) $voyage->trip_id : null,
            (string) $voyage->water_route_id,
            (string) $voyage->program_id,
        );

        $targetStatus = $voyage->status;

        if (! ($patch->status instanceof Optional) && $patch->status !== null) {
            $targetStatus = VoyageStatus::from($patch->status);
            $this->guardImmutableLifecycleFields($voyage, $targetStatus);
        }

        $this->assertRequiredLifecycleTimestamps($voyage, $targetStatus);
        $voyage->save();

        if ($targetStatus !== $voyage->status) {
            if ($this->isRevertTransition($voyage->status, $targetStatus)) {
                $this->applyRevertTransition($voyage->fresh() ?? $voyage, $targetStatus, $userId);
            } elseif ($this->isLifecycleTransitionStatus($targetStatus)) {
                $this->applyStatusTransition($voyage->fresh() ?? $voyage, $targetStatus, $userId);
            } else {
                $voyage->status = $targetStatus;
                $voyage->save();
            }
        }
    }

    /**
     * Staff who revert an arrival clear its time. A device offline that starts the departure late does not.
     */
    private function revertsArrival(VoyagePatchData $patch): bool
    {
        return $patch->status === VoyageStatus::Underway->value && $patch->arrived_at === null;
    }

    /**
     * Whether a departure that has arrived went through this change already: it is sent again.
     */
    private function isAlreadyApplied(VoyagePatchData $patch, Voyage $voyage): bool
    {
        $isPastStatus = match ($patch->status) {
            VoyageStatus::Completed->value => true,
            VoyageStatus::Underway->value => ! ($patch->started_at instanceof Optional),
            default => $patch->status instanceof Optional,
        };

        return $isPastStatus && $voyage->replicate()
            ->syncOriginal()
            ->fill(Arr::except($patch->toArray(), 'status'))
            ->isClean();
    }

    private function persistedStatusBeforeTransition(
        VoyageStatus $targetStatus,
        ?VoyageStatus $existingStatus,
    ): VoyageStatus {
        if (! $this->isLifecycleTransitionStatus($targetStatus)) {
            return $targetStatus;
        }

        return $existingStatus ?? VoyageStatus::Draft;
    }

    private function patchTimestamp(?CarbonInterface $value): ?CarbonImmutable
    {
        if ($value === null) {
            return null;
        }

        return CarbonImmutable::instance($value);
    }

    private function assertRequiredLifecycleTimestamps(Voyage $voyage, VoyageStatus $targetStatus): void
    {
        if ($targetStatus === VoyageStatus::Underway && $voyage->started_at === null) {
            throw ValidationException::withMessages([
                'started_at' => __('A departure start time is required when marking underway.'),
            ]);
        }

        if ($targetStatus === VoyageStatus::Completed && $voyage->arrived_at === null) {
            throw ValidationException::withMessages([
                'arrived_at' => __('An arrival time is required when marking completed.'),
            ]);
        }
    }

    private function isLifecycleTransitionStatus(VoyageStatus $status): bool
    {
        return $status === VoyageStatus::Underway
            || $status === VoyageStatus::Completed
            || $status === VoyageStatus::Cancelled;
    }

    private function applyStatusTransition(
        Voyage $voyage,
        VoyageStatus $status,
        string $userId,
        bool $createdForTripCancellation = false,
    ): void {
        if ($status === VoyageStatus::Underway) {
            StartVoyageAction::run($voyage, $userId);

            return;
        }

        if ($status === VoyageStatus::Completed) {
            MarkVoyageArrivedAction::run($voyage, $userId);

            return;
        }

        if ($status === VoyageStatus::Cancelled) {
            CancelVoyageAction::run($voyage, $userId, $createdForTripCancellation);
        }
    }

    private function applyRevertTransition(Voyage $voyage, VoyageStatus $status, string $userId): void
    {
        if ($status === VoyageStatus::Ready) {
            if ($voyage->status === VoyageStatus::Cancelled) {
                UncancelVoyageAction::run($voyage, $userId);

                return;
            }

            RevertVoyageDepartureAction::run($voyage, $userId);

            return;
        }

        if ($status === VoyageStatus::Draft && $voyage->status === VoyageStatus::Cancelled) {
            UncancelVoyageAction::run($voyage, $userId);

            return;
        }

        if ($status === VoyageStatus::Underway) {
            RevertVoyageArrivalAction::run($voyage, $userId);
        }
    }

    private function isRevertTransition(VoyageStatus $currentStatus, VoyageStatus $targetStatus): bool
    {
        return $this->isRevertDepartureTransition($currentStatus, $targetStatus)
            || $this->isRevertArrivalTransition($currentStatus, $targetStatus)
            || $this->isRevertCancelTransition($currentStatus, $targetStatus);
    }

    private function isRevertDepartureTransition(VoyageStatus $currentStatus, VoyageStatus $targetStatus): bool
    {
        return $currentStatus === VoyageStatus::Underway
            && $targetStatus === VoyageStatus::Ready;
    }

    private function isRevertArrivalTransition(VoyageStatus $currentStatus, VoyageStatus $targetStatus): bool
    {
        return $currentStatus === VoyageStatus::Completed
            && $targetStatus === VoyageStatus::Underway;
    }

    private function isRevertCancelTransition(VoyageStatus $currentStatus, VoyageStatus $targetStatus): bool
    {
        return $currentStatus === VoyageStatus::Cancelled
            && ($targetStatus === VoyageStatus::Ready || $targetStatus === VoyageStatus::Draft);
    }

    private function guardImmutableLifecycleFields(Voyage $voyage, VoyageStatus $nextStatus): void
    {
        if ($this->isRevertTransition($voyage->status, $nextStatus)) {
            return;
        }

        if (
            $voyage->status === VoyageStatus::Completed
            && $nextStatus !== VoyageStatus::Completed
        ) {
            throw ValidationException::withMessages([
                'status' => __('A completed departure cannot change status.'),
            ]);
        }

        if (
            $voyage->status === VoyageStatus::Underway
            && $nextStatus === VoyageStatus::Draft
        ) {
            throw ValidationException::withMessages([
                'status' => __('An underway departure cannot return to draft.'),
            ]);
        }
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
