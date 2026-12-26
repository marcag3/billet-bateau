<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Models\BoatType;
use App\Models\Program;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Validation\ValidationException;
use Lorisleiva\Actions\Concerns\AsAction;
use Spatie\LaravelData\Data;

/**
 * Base for per-table PowerSync CRUD appliers.
 *
 * Owns the DELETE / PUT / PATCH dispatch and payload validation; subclasses
 * implement the table-specific delete, put and patch logic.
 *
 * @template TPut of Data
 * @template TPatch of Data
 */
abstract class PowerSyncCrudAction
{
    use AsAction;

    final public function handle(PowerSyncCrudEntryData $entry, string $userId): void
    {
        $id = $entry->id;
        $op = $entry->op;
        /** @var array<string, mixed> $raw */
        $raw = $entry->data ?? [];

        if ($op === PowerSyncCrudEntryData::OP_PUT && $this->patchesExistingRow($id)) {
            $op = PowerSyncCrudEntryData::OP_PATCH;
        }

        if ($op === PowerSyncCrudEntryData::OP_DELETE) {
            $this->applyDelete($id, $userId);

            return;
        }

        if ($op === PowerSyncCrudEntryData::OP_PUT) {
            $this->applyPut($id, $this->putDataClass()::validateAndCreate($raw), $userId);

            return;
        }

        if ($op === PowerSyncCrudEntryData::OP_PATCH) {
            $patchDataClass = $this->patchDataClass();

            if ($patchDataClass === null) {
                throw ValidationException::withMessages([
                    'op' => __('PATCH is not supported for :table.', ['table' => $this->tableName()]),
                ]);
            }

            $this->applyPatch($id, $patchDataClass::validateAndCreate($raw), $userId);

            return;
        }

        throw ValidationException::withMessages([
            'op' => __('Unsupported operation :op for :table.', ['op' => $op, 'table' => $this->tableName()]),
        ]);
    }

    /**
     * Upload table name, used in error messages.
     */
    abstract protected function tableName(): string;

    /**
     * @return class-string<TPut>
     */
    abstract protected function putDataClass(): string;

    /**
     * Null when the table does not accept PATCH.
     *
     * @return class-string<TPatch>|null
     */
    abstract protected function patchDataClass(): ?string;

    /**
     * Whether the row of a PUT exists and takes it like a PATCH, which changes only the columns it holds.
     * `applyPut()` then only creates rows. Otherwise, `applyPut()` handles both.
     *
     * A device sends its creations again when their upload got no answer. So the PATCH must accept all that
     * the creation accepts.
     */
    protected function patchesExistingRow(string $id): bool
    {
        return false;
    }

    abstract protected function applyDelete(string $id, string $userId): void;

    /**
     * @param  TPut  $data
     */
    abstract protected function applyPut(string $id, Data $data, string $userId): void;

    /**
     * Load the row with `firstOrFail()`: a missing one is reported to staff, whose change is lost.
     *
     * @param  TPatch  $data
     *
     * @throws ModelNotFoundException
     */
    protected function applyPatch(string $id, Data $data, string $userId): void
    {
        throw new \LogicException(static::class.' declares a patch data class but does not apply patches.');
    }

    /**
     * Refuses a creation without this value, with a reason that names it as staff know it.
     *
     * @phpstan-assert !null $value
     *
     * @throws ValidationException
     */
    protected function assertFilled(string $column, mixed $value, string $reason): void
    {
        if (blank($value)) {
            throw ValidationException::withMessages(["data.{$column}" => $reason]);
        }
    }

    /**
     * Authorization hook shared by appliers: the user must manage the given program.
     *
     * @throws AuthorizationException
     */
    protected function assertProgramManaged(?string $programId, string $userId): void
    {
        $program = $programId === null ? null : Program::query()->whereKey($programId)->first();

        if ($program === null || ! $program->userCanManage($userId)) {
            throw new AuthorizationException;
        }
    }

    /**
     * Rejects a write that would move an existing row into a different program.
     *
     * @throws AuthorizationException
     */
    protected function assertProgramUnchanged(?string $existingProgramId, ?string $incomingProgramId): void
    {
        if ($incomingProgramId !== null && (string) $existingProgramId !== $incomingProgramId) {
            throw new AuthorizationException;
        }
    }

    /**
     * @throws ValidationException
     */
    protected function assertBoatTypeBelongsToProgram(?string $boatTypeId, string $programId): void
    {
        if ($boatTypeId === null) {
            return;
        }

        $boatType = BoatType::query()->whereKey($boatTypeId)->first();

        if ($boatType === null || (string) $boatType->program_id !== $programId) {
            throw ValidationException::withMessages([
                'data.boat_type_id' => __('Boat type must belong to the same program.'),
            ]);
        }
    }

    /**
     * @throws ValidationException
     */
    protected function assertWaterRouteBelongsToProgram(?string $waterRouteId, string $programId): void
    {
        if ($waterRouteId === null) {
            return;
        }

        $route = WaterRoute::query()->whereKey($waterRouteId)->first();

        if ($route === null || (string) $route->program_id !== $programId) {
            throw ValidationException::withMessages([
                'data.water_route_id' => __('Water route must belong to the same program.'),
            ]);
        }
    }

    /**
     * Loads the voyage an existing row belongs to; a row whose voyage is gone cannot be authorized.
     *
     * @throws AuthorizationException
     */
    protected function existingVoyageOrFail(?string $voyageId): Voyage
    {
        $voyage = $voyageId === null ? null : Voyage::query()->whereKey($voyageId)->first();

        if ($voyage === null) {
            throw new AuthorizationException;
        }

        return $voyage;
    }
}
