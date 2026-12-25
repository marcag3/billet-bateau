<?php

namespace App\Actions\PowerSync;

use App\Actions\PowerSync\Concerns\ReplacesBanner;
use App\Data\PowerSync\Products\ProductPatchData;
use App\Data\PowerSync\Products\ProductPutData;
use App\Models\Product;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;
use Spatie\LaravelData\Optional;

/**
 * Applies PowerSync CRUD for {@see Product} rows (products upload type).
 *
 * @extends PowerSyncCrudAction<ProductPutData, ProductPatchData>
 */
final class ApplyProductPowerSyncCrudAction extends PowerSyncCrudAction
{
    use ReplacesBanner;

    protected function tableName(): string
    {
        return 'products';
    }

    protected function putDataClass(): string
    {
        return ProductPutData::class;
    }

    protected function patchDataClass(): string
    {
        return ProductPatchData::class;
    }

    protected function applyDelete(string $id, string $userId): void
    {
        $product = Product::query()->whereKey($id)->first();

        if ($product === null) {
            return;
        }

        $this->assertProgramManaged((string) $product->program_id, $userId);

        if ($product->trips()->exists()) {
            throw ValidationException::withMessages([
                'id' => __('Cannot delete a product that is still used by trips.'),
            ]);
        }

        $previousBannerKey = $product->banner_object_key;
        $product->delete();
        $this->deleteBanner($previousBannerKey);
    }

    protected function patchesExistingRow(string $id): bool
    {
        return Product::query()->whereKey($id)->exists();
    }

    /**
     * @param  ProductPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $this->assertFilled('program_id', $dto->program_id, __('Program is required.'));
        $this->assertFilled('name', $dto->name, __('Name is required.'));

        $this->assertProgramManaged($dto->program_id, $userId);
        $this->assertBoatTypeBelongsToProgram($dto->boat_type_id, $dto->program_id);
        $this->assertWaterRouteBelongsToProgram($dto->water_route_id, $dto->program_id);

        Product::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $dto->program_id,
                'name' => $dto->name,
                'description' => $dto->description,
                'capacity' => $dto->capacity,
                'boat_type_id' => $dto->boat_type_id,
                'water_route_id' => $dto->water_route_id,
                ...$this->bannerAttributes($dto, $dto->program_id),
            ],
        );
    }

    /**
     * @param  ProductPatchData  $patch
     */
    protected function applyPatch(string $id, Data $patch, string $userId): void
    {
        $product = Product::query()->whereKey($id)->firstOrFail();

        $programId = (string) $product->program_id;
        $this->assertProgramManaged($programId, $userId);

        if (! ($patch->program_id instanceof Optional)) {
            $incoming = $patch->program_id;
            if ($incoming !== null && $incoming !== $programId) {
                throw new AuthorizationException;
            }
        }

        if (! ($patch->name instanceof Optional)) {
            if ($patch->name === null || $patch->name === '') {
                throw ValidationException::withMessages([
                    'data.name' => __('Name is required.'),
                ]);
            }
            $product->name = $patch->name;
        }

        if (! ($patch->description instanceof Optional)) {
            $product->description = $patch->description;
        }

        if (! ($patch->capacity instanceof Optional)) {
            $product->capacity = (int) $patch->capacity;
        }

        if (! ($patch->boat_type_id instanceof Optional)) {
            $this->assertBoatTypeBelongsToProgram($patch->boat_type_id, $programId);
            $product->boat_type_id = $patch->boat_type_id;
        }

        if (! ($patch->water_route_id instanceof Optional)) {
            $this->assertWaterRouteBelongsToProgram($patch->water_route_id, $programId);
            $product->water_route_id = $patch->water_route_id;
        }

        $previousBannerKey = $product->banner_object_key;

        $this->patchBanner($product, $patch);

        $product->save();

        $this->deleteReplacedBanner($previousBannerKey, $product->banner_object_key);
    }
}
