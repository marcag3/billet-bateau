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
use App\PowerSync\UploadWarnings;
use App\Support\ProgramTimezone;
use App\Support\Voyages\VoyageAlias;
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
    public function __construct(private readonly UploadWarnings $uploadWarnings) {}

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

        // Without its trip, a cancelled departure has nothing left to reopen or to restore.
        if ($voyage->status === VoyageStatus::Cancelled && $voyage->trip_id !== null) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure was cancelled and cannot be deleted: its trip would open to bookings again. To go back, restore the trip.'),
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
        $departure = $this->existingDeparture($id, $resolved->trip_id);

        if ($departure !== null) {
            VoyageProgramResolver::assertProgramManaged($departure, $userId);
            $this->joinExistingDeparture($departure, $status, $userId, $this->cancellationReason($dto));

            return;
        }

        $persistedStatus = $this->isLifecycleTransitionStatus($status) ? VoyageStatus::Draft : $status;

        $voyage = new Voyage([
            'id' => $id,
            'program_id' => $resolved->program_id,
            'user_id' => $userId,
            'trip_id' => $resolved->trip_id,
            'water_route_id' => $resolved->water_route_id,
            'scheduled_departure_at' => $resolved->scheduled_departure_at,
            'status' => $persistedStatus,
        ]);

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
                createdForTripCancellation: $status === VoyageStatus::Cancelled,
                cancellationReason: $this->cancellationReason($dto),
            );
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
        string $userId,
        ?string $cancellationReason,
    ): void {
        if ($status === VoyageStatus::Ready && $departure->status === VoyageStatus::Draft) {
            $departure->update(['status' => VoyageStatus::Ready]);
        }

        if ($status !== VoyageStatus::Cancelled) {
            return;
        }

        CancelVoyageAction::run($departure, $userId, reason: $cancellationReason);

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

        if ($voyage->status === VoyageStatus::Completed && ! $this->revertsArrival($patch)) {
            if ($this->isAlreadyApplied($patch, $voyage)) {
                return;
            }

            throw ValidationException::withMessages([
                'voyage' => __('A completed departure cannot be modified.'),
            ]);
        }

        if (
            $voyage->status === VoyageStatus::Underway
            && $patch->status === VoyageStatus::Ready->value
            && ! $this->revertsDeparture($patch)
        ) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure left before this change: it stays under way.'),
            ]);
        }

        // Undoing a departure is not restoring its trip, which would email the guests.
        if ($voyage->status === VoyageStatus::Cancelled && $this->revertsDeparture($patch)) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure was cancelled meanwhile: it stays cancelled.'),
            ]);
        }

        $this->assertUndoesWhatTheDeviceSaw($voyage, $patch);

        if (! ($patch->trip_id instanceof Optional)) {
            $this->assertCancellationStaysOnItsTrip($voyage, $patch->trip_id);
            $voyage->trip_id = $patch->trip_id;
        }

        if (! ($patch->water_route_id instanceof Optional)) {
            $voyage->water_route_id = $patch->water_route_id;
        }

        if (! ($patch->scheduled_departure_at instanceof Optional)) {
            $voyage->scheduled_departure_at = $patch->scheduled_departure_at;
        }

        if (! ($patch->started_at instanceof Optional) && ! $this->startsAgain($voyage, $patch)) {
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
                $this->applyStatusTransition(
                    $voyage->fresh() ?? $voyage,
                    $targetStatus,
                    $userId,
                    cancellationReason: $this->cancellationReason($patch),
                );
            } else {
                $voyage->status = $targetStatus;
                $voyage->save();
            }
        }
    }

    /**
     * A device offline may move a departure that was cancelled since: its trip would open to bookings again.
     *
     * @throws ValidationException
     */
    private function assertCancellationStaysOnItsTrip(Voyage $voyage, ?string $tripId): void
    {
        if (
            $voyage->status === VoyageStatus::Cancelled
            && $voyage->trip_id !== null
            && $voyage->trip_id !== $tripId
        ) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure was cancelled and cannot move to another trip. Restore it first.'),
            ]);
        }
    }

    /**
     * Another device may have recorded the real departure or arrival, or corrected its time, before the undo
     * of this one arrives. The database keeps whole seconds, and a device milliseconds.
     *
     * @throws ValidationException
     */
    private function assertUndoesWhatTheDeviceSaw(Voyage $voyage, VoyagePatchData $patch): void
    {
        if (
            $voyage->status === VoyageStatus::Underway
            && $this->revertsDeparture($patch)
            && $this->isAnotherTime($voyage->started_at, $patch->undone_started_at)
        ) {
            throw ValidationException::withMessages([
                'voyage' => __('This departure was also recorded or corrected on another device, at :time: it stays under way. If it is wrong, undo it again.', [
                    'time' => ProgramTimezone::formatTime($voyage->started_at, app()->getLocale(), $voyage->program),
                ]),
            ]);
        }

        if (
            $voyage->status === VoyageStatus::Completed
            && $this->revertsArrival($patch)
            && $this->isAnotherTime($voyage->arrived_at, $patch->undone_arrived_at)
        ) {
            throw ValidationException::withMessages([
                'voyage' => __('This arrival was also recorded or corrected on another device, at :time: the trip stays completed. If it is wrong, undo it again.', [
                    'time' => ProgramTimezone::formatTime($voyage->arrived_at, app()->getLocale(), $voyage->program),
                ]),
            ]);
        }
    }

    /**
     * @phpstan-assert-if-true CarbonInterface $recordedAt
     */
    private function isAnotherTime(?CarbonInterface $recordedAt, CarbonInterface|Optional|null $undoneAt): bool
    {
        return $recordedAt !== null
            && $undoneAt instanceof CarbonInterface
            && $recordedAt->getTimestamp() !== $undoneAt->getTimestamp();
    }

    /**
     * Whether a departure that already left is started once more, by a second device or an upload sent again:
     * the time received first stays. Staff who correct the time do not send the status.
     */
    private function startsAgain(Voyage $voyage, VoyagePatchData $patch): bool
    {
        return $voyage->status === VoyageStatus::Underway
            && $patch->status === VoyageStatus::Underway->value;
    }

    /**
     * Staff who revert a departure clear its time. A device offline that cancels a trip, then restores it,
     * does not: the departure may have left meanwhile.
     */
    private function revertsDeparture(VoyagePatchData $patch): bool
    {
        return $patch->started_at === null;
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
            ->fill(Arr::except($patch->toArray(), ['status', 'undone_started_at', 'undone_arrived_at']))
            ->isClean();
    }

    /**
     * Only a cancellation that applies saves it. Devices that queued theirs before the field existed leave it out.
     */
    private function cancellationReason(VoyagePutData|VoyagePatchData $data): ?string
    {
        return $data->cancellation_reason instanceof Optional ? null : $data->cancellation_reason;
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
        ?string $cancellationReason = null,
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
            CancelVoyageAction::run($voyage, $userId, $createdForTripCancellation, $cancellationReason);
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
