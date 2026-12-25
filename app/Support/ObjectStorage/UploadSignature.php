<?php

declare(strict_types=1);

namespace App\Support\ObjectStorage;

use Aws\Signature\S3SignatureV4;

/**
 * Presigns an upload with its type, size and cache lifetime, so that the storage refuses any other.
 * The SDK leaves these headers out by default, for a caller who does not know them in advance.
 */
final class UploadSignature extends S3SignatureV4
{
    /**
     * @return array<string, true>
     */
    protected function getHeaderBlacklist(): array
    {
        return array_diff_key(parent::getHeaderBlacklist(), ['cache-control' => true, 'content-length' => true]);
    }

    /**
     * @return array<string, true>
     */
    protected function getPresignHeaderDenyList(): array
    {
        return array_diff_key(parent::getPresignHeaderDenyList(), ['content-type' => true]);
    }
}
