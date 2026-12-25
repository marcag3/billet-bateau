<?php

declare(strict_types=1);

namespace App\Actions\Media;

use App\Support\Media\BannerReferences;
use App\Support\ObjectStorage\ObjectStorage;
use Illuminate\Support\Facades\Log;
use Lorisleiva\Actions\Concerns\AsAction;
use Throwable;

/**
 * Deletes a photo from the object storage, unless a row still uses it.
 * Best effort: failures are logged and never thrown.
 */
final class TryDeleteUnusedBannerAction
{
    use AsAction;

    public function __construct(
        private readonly ObjectStorage $objectStorage,
        private readonly BannerReferences $bannerReferences,
    ) {}

    public function handle(?string $objectKey): void
    {
        if ($objectKey === null || $objectKey === '') {
            return;
        }

        try {
            if (! $this->bannerReferences->isUsed($objectKey)) {
                $this->objectStorage->delete($objectKey);
            }
        } catch (Throwable $e) {
            Log::warning('Stored object delete failed.', [
                'object_key' => $objectKey,
                'exception' => $e,
            ]);
        }
    }
}
