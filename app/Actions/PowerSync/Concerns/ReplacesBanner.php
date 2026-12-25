<?php

namespace App\Actions\PowerSync\Concerns;

use App\Actions\Media\TryDeleteStoredObjectAction;
use App\Data\PowerSync\BoatTypes\BoatTypePatchData;
use App\Data\PowerSync\BoatTypes\BoatTypeResolvedPutData;
use App\Data\PowerSync\Products\ProductPatchData;
use App\Data\PowerSync\Products\ProductResolvedPutData;
use App\Data\PowerSync\Programs\ProgramPatchData;
use App\Data\PowerSync\Programs\ProgramResolvedPutData;
use App\Models\BoatType;
use App\Models\Product;
use App\Models\Program;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Spatie\LaravelData\Optional;

/**
 * The photo of a row: its details in the `banner_*` columns, and its file in the object storage.
 */
trait ReplacesBanner
{
    /**
     * @return array<string, mixed>
     */
    private function bannerAttributes(ProgramResolvedPutData|ProductResolvedPutData|BoatTypeResolvedPutData $data): array
    {
        $hasBanner = filled($data->banner_object_key);

        return [
            'banner_object_key' => $hasBanner ? $data->banner_object_key : null,
            'banner_mime_type' => $hasBanner ? $data->banner_mime_type : null,
            'banner_size_bytes' => $hasBanner ? $data->banner_size_bytes : null,
            'banner_etag' => $hasBanner ? $data->banner_etag : null,
            'banner_uploaded_at' => $hasBanner ? $this->bannerUploadedAt($data->banner_uploaded_at) : null,
        ];
    }

    private function patchBanner(
        Program|Product|BoatType $row,
        ProgramPatchData|ProductPatchData|BoatTypePatchData $patch,
    ): void {
        if (! ($patch->banner_object_key instanceof Optional)) {
            $row->banner_object_key = $patch->banner_object_key;
        }

        if (! ($patch->banner_mime_type instanceof Optional)) {
            $row->banner_mime_type = $patch->banner_mime_type;
        }

        if (! ($patch->banner_size_bytes instanceof Optional)) {
            $row->banner_size_bytes = $patch->banner_size_bytes;
        }

        if (! ($patch->banner_etag instanceof Optional)) {
            $row->banner_etag = $patch->banner_etag;
        }

        if (! ($patch->banner_uploaded_at instanceof Optional)) {
            $row->banner_uploaded_at = $this->bannerUploadedAt($patch->banner_uploaded_at);
        }

        if (blank($row->banner_object_key)) {
            $row->banner_object_key = null;
            $row->banner_mime_type = null;
            $row->banner_size_bytes = null;
            $row->banner_etag = null;
            $row->banner_uploaded_at = null;
        }
    }

    private function deleteReplacedBanner(?string $previousKey, ?string $newKey): void
    {
        if ($previousKey !== $newKey) {
            $this->deleteBanner($previousKey);
        }
    }

    /**
     * After the commit: a row that is rolled back still needs its file.
     */
    private function deleteBanner(?string $key): void
    {
        DB::afterCommit(static fn () => TryDeleteStoredObjectAction::run($key));
    }

    private function bannerUploadedAt(?string $uploadedAt): ?CarbonImmutable
    {
        return filled($uploadedAt) ? CarbonImmutable::parse($uploadedAt) : null;
    }
}
