<?php

namespace App\Actions\PowerSync;

use App\Actions\PowerSync\Concerns\ReplacesBanner;
use App\Data\PowerSync\Products\ProductPatchData;
use App\Data\PowerSync\Products\ProductPutData;
use App\Data\PowerSync\Products\ProductPutPayloadResolver;
use App\Data\PowerSync\Products\ProductResolvedPutData;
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

    /**
     * @param  ProductPutData  $dto
     */
    protected function applyPut(string $id, Data $dto, string $userId): void
    {
        $existing = Product::query()->whereKey($id)->first();

        $merged = ProductPutPayloadResolver::resolve($dto, $existing);
        $resolved = ProductResolvedPutData::validateAndCreate($merged);

        $this->assertProgramManaged($resolved->program_id, $userId);

        $this->assertBoatTypeBelongsToProgram($resolved->boat_type_id, $resolved->program_id);
        $this->assertWaterRouteBelongsToProgram($resolved->water_route_id, $resolved->program_id);

        $previousBannerKey = $existing?->banner_object_key;

        Product::query()->updateOrCreate(
            ['id' => $id],
            [
                'program_id' => $resolved->program_id,
                'name' => $resolved->name,
                'description' => $resolved->description,
                'capacity' => $resolved->capacity,
                'boat_type_id' => $resolved->boat_type_id,
                'water_route_id' => $resolved->water_route_id,
                ...$this->bannerAttributes($resolved),
            ],
        );

        $this->deleteReplacedBanner($previousBannerKey, $resolved->banner_object_key);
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
