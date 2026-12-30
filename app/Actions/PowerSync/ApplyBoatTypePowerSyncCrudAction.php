<?php

namespace App\Actions\PowerSync;

use App\Actions\PowerSync\Concerns\ReplacesBanner;
use App\Data\PowerSync\BoatTypes\BoatTypePatchData;
use App\Data\PowerSync\BoatTypes\BoatTypePutData;
use App\Models\BoatType;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see BoatType} rows (boat_types upload type).
 *
 * @extends PowerSyncCrudAction<BoatTypePutData, BoatTypePatchData>
 */
final class ApplyBoatTypePowerSyncCrudAction extends PowerSyncCrudAction
{
    use ReplacesBanner;

    protected function putDataClass(): string
    {
        return BoatTypePutData::class;
    }

    protected function patchDataClass(): string
    {
        return BoatTypePatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $boatType = BoatType::query()->whereKey($id)->first();

        if ($boatType === null) {
            return;
        }

        $this->assertProgramManaged($boatType->program_id, $userId);
        $this->assertUnused($boatType, [
            'boats' => __('Cannot delete a boat type that is still used by a boat, retired or not.'),
            'products' => __('Cannot delete a boat type that is still used by a product.'),
        ]);

        $previousBannerKey = $boatType->banner_object_key;
        $boatType->delete();
        $this->deleteBanner($previousBannerKey);
    }

    protected function patchesExistingRow(string $id): bool
    {
        return BoatType::query()->whereKey($id)->exists();
    }

    /**
     * @param  BoatTypePutData  $data
     */
    protected function applyPut(string $id, Data $data, string $userId): void
    {
        $this->assertProgramManaged($data->program_id, $userId);

        BoatType::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $data->program_id,
                'name' => $data->name ?? __('Untitled'),
                ...$this->bannerAttributes($data, $data->program_id),
            ],
        );
    }

    /**
     * @param  BoatTypePatchData  $data
     */
    protected function applyPatch(string $id, Data $data, string $userId): void
    {
        $boatType = BoatType::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged($boatType->program_id, $userId);

        $previousBannerKey = $boatType->banner_object_key;

        if (! ($data->program_id instanceof Optional)) {
            $this->assertProgramUnchanged($boatType->program_id, $data->program_id);
        }

        if (! ($data->name instanceof Optional)) {
            $boatType->name = $data->name;
        }

        $this->patchBanner($boatType, $data);

        $boatType->save();

        $this->deleteReplacedBanner($previousBannerKey, $boatType->banner_object_key);
    }
}
