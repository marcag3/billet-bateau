<?php

namespace App\Actions\PowerSync;

use App\Actions\PowerSync\Concerns\ReplacesBanner;
use App\Data\PowerSync\BoatTypes\BoatTypePatchData;
use App\Data\PowerSync\BoatTypes\BoatTypePutData;
use App\Data\PowerSync\BoatTypes\BoatTypeResolvedPutData;
use App\Models\BoatType;
use Illuminate\Validation\ValidationException;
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

    protected function tableName(): string
    {
        return 'boat_types';
    }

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

        $previousBannerKey = $boatType->banner_object_key;
        $boatType->delete();
        $this->deleteBanner($previousBannerKey);
    }

    /**
     * @param  BoatTypePutData  $data
     */
    protected function applyPut(string $id, Data $data, string $userId): void
    {
        $this->assertProgramManaged($data->program_id, $userId);

        $existing = BoatType::query()->whereKey($id)->first();

        if ($existing !== null) {
            $this->assertProgramManaged($existing->program_id, $userId);
            $this->assertProgramUnchanged($existing->program_id, $data->program_id);
        }

        $previousBannerKey = $existing?->banner_object_key;

        $resolved = BoatTypeResolvedPutData::fromPut($data);

        BoatType::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $resolved->program_id,
                'name' => $resolved->name,
                ...$this->bannerAttributes($resolved, $resolved->program_id, $previousBannerKey),
            ],
        );

        $this->deleteReplacedBanner($previousBannerKey, $resolved->banner_object_key);
    }

    /**
     * @param  BoatTypePatchData  $data
     */
    protected function applyPatch(string $id, Data $data, string $userId): void
    {
        $boatType = BoatType::query()->whereKey($id)->firstOrFail();

        $this->assertProgramManaged($boatType->program_id, $userId);

        $previousBannerKey = $boatType->banner_object_key;

        if (! ($data->name instanceof Optional)) {
            if ($data->name === null || $data->name === '') {
                throw ValidationException::withMessages([
                    'data.name' => __('Name is required.'),
                ]);
            }
            $boatType->name = $data->name;
        }

        $this->patchBanner($boatType, $data);

        $boatType->save();

        $this->deleteReplacedBanner($previousBannerKey, $boatType->banner_object_key);
    }
}
