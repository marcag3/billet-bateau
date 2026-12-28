<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\WaterRoutes\WaterRoutePatchData;
use App\Data\PowerSync\WaterRoutes\WaterRoutePreparation;
use App\Data\PowerSync\WaterRoutes\WaterRoutePutData;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see WaterRoute} rows (water_routes upload type).
 *
 * @extends PowerSyncCrudAction<WaterRoutePutData, WaterRoutePatchData>
 */
final class ApplyWaterRoutePowerSyncCrudAction extends PowerSyncCrudAction
{
    protected function tableName(): string
    {
        return 'water_routes';
    }

    protected function putDataClass(): string
    {
        return WaterRoutePutData::class;
    }

    protected function patchDataClass(): string
    {
        return WaterRoutePatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $route = WaterRoute::query()->whereKey($id)->first();

        if ($route === null) {
            return;
        }

        $this->assertProgramManaged($route->program_id, $userId);

        if ($route->voyages()->exists()) {
            throw ValidationException::withMessages([
                'id' => __('Cannot delete a water route that is still used by a voyage.'),
            ]);
        }

        // Without its route, a deleted departure does not come back.
        Voyage::onlyTrashed()->whereBelongsTo($route)->forceDelete();
        $route->delete();
    }

    protected function patchesExistingRow(string $id): bool
    {
        return WaterRoute::query()->whereKey($id)->exists();
    }

    /**
     * @param  WaterRoutePutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $this->assertProgramManaged($dto->program_id, $userId);

        WaterRoute::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $dto->program_id,
                'name' => $dto->name ?? __('Untitled'),
                'duration_minutes' => $dto->duration_minutes,
                'preparation_minutes' => WaterRoutePreparation::resolve(
                    $dto->preparation_minutes,
                    null,
                    $dto->duration_minutes,
                ),
                'trace' => $dto->trace,
            ],
        );
    }

    /**
     * @param  WaterRoutePatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $route = WaterRoute::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged($route->program_id, $userId);

        if (! ($patch->program_id instanceof Optional)) {
            $incoming = $patch->program_id;
            if ($incoming !== null && $incoming !== (string) $route->program_id) {
                throw new AuthorizationException;
            }
        }

        if (! ($patch->name instanceof Optional)) {
            $route->name = $patch->name;
        }

        if (! ($patch->duration_minutes instanceof Optional)) {
            $route->duration_minutes = $patch->duration_minutes;
        }

        $route->preparation_minutes = WaterRoutePreparation::resolve(
            $patch->preparation_minutes,
            $route->preparation_minutes,
            $route->duration_minutes,
        );

        if (! ($patch->trace instanceof Optional)) {
            $route->trace = $patch->trace;
        }

        $route->save();
    }
}
