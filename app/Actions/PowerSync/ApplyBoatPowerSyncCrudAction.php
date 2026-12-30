<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\Boats\BoatPatchData;
use App\Data\PowerSync\Boats\BoatPutData;
use App\Models\Boat;
use Carbon\CarbonImmutable;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see Boat} rows (boats upload type).
 *
 * @extends PowerSyncCrudAction<BoatPutData, BoatPatchData>
 */
final class ApplyBoatPowerSyncCrudAction extends PowerSyncCrudAction
{
    protected function putDataClass(): string
    {
        return BoatPutData::class;
    }

    protected function patchDataClass(): string
    {
        return BoatPatchData::class;
    }

    /**
     * Retires it: the departures that have it keep it, those made offline meanwhile too. Only an app not updated yet
     * deletes one.
     */
    protected function applyDelete(string $id, string $userId): void
    {
        $boat = Boat::query()->whereKey($id)->first();

        if ($boat === null) {
            return;
        }

        $this->assertProgramManaged($boat->program_id, $userId);

        $boat->retired_at ??= now();
        $boat->save();
    }

    protected function patchesExistingRow(string $id): bool
    {
        return Boat::query()->whereKey($id)->exists();
    }

    /**
     * @param  BoatPutData  $data
     */
    protected function applyPut(string $id, Data $data, string $userId): void
    {
        $this->assertProgramManaged($data->program_id, $userId);
        $this->assertBoatTypeBelongsToProgram($data->boat_type_id, $data->program_id);

        Boat::query()->updateOrCreate(
            ['id' => $id],
            [
                'name' => $data->name ?? __('Untitled'),
                'capacity' => $data->capacity,
                'notes' => $data->notes,
                'boat_type_id' => $data->boat_type_id,
                'program_id' => $data->program_id,
                'retired_at' => $data->retired_at,
            ],
        );
    }

    /**
     * @param  BoatPatchData  $data
     */
    protected function applyPatch(string $id, Data $data, string $userId): void
    {
        $boat = Boat::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged($boat->program_id, $userId);

        if (! ($data->name instanceof Optional)) {
            $boat->name = $data->name;
        }

        if (! ($data->notes instanceof Optional)) {
            $boat->notes = $data->notes;
        }

        if (! ($data->capacity instanceof Optional)) {
            $boat->capacity = $data->capacity;
        }

        if (! ($data->program_id instanceof Optional)) {
            $this->assertProgramUnchanged($boat->program_id, $data->program_id);
        }

        if (! ($data->boat_type_id instanceof Optional)) {
            $this->assertBoatTypeBelongsToProgram($data->boat_type_id, (string) $boat->program_id);
            $boat->boat_type_id = $data->boat_type_id;
        }

        if (! ($data->retired_at instanceof Optional)) {
            $boat->retired_at = $data->retired_at === null ? null : CarbonImmutable::parse($data->retired_at);
        }

        $boat->save();
    }
}
