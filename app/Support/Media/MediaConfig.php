<?php

declare(strict_types=1);

namespace App\Support\Media;

use App\Support\UrlOrigin;

final class MediaConfig
{
    /**
     * Browser-facing base URL for public object keys (no trailing slash).
     */
    public static function publicBaseUrl(): string
    {
        return rtrim((string) config('media.public_base_url', ''), '/');
    }

    /**
     * Origins allowed for cross-origin image caching in the app service worker.
     *
     * @return list<string>
     */
    public static function trustedImageOrigins(): array
    {
        $origins = [];

        $base = self::publicBaseUrl();
        if ($base !== '') {
            $origin = UrlOrigin::of($base);
            if ($origin !== null) {
                $origins[] = $origin;
            }
        }

        $extra = config('media.trusted_origins');
        if (is_string($extra) && $extra !== '') {
            foreach (explode(',', $extra) as $part) {
                $trimmed = trim($part);
                if ($trimmed === '') {
                    continue;
                }

                $origin = str_contains($trimmed, '://')
                    ? UrlOrigin::of($trimmed)
                    : $trimmed;

                if ($origin !== null) {
                    $origins[] = $origin;
                }
            }
        }

        return array_values(array_unique($origins));
    }

    /**
     * @return array{publicBaseUrl: string, trustedImageOrigins: list<string>}
     */
    public static function serviceWorkerPayload(): array
    {
        return [
            'publicBaseUrl' => self::publicBaseUrl(),
            'trustedImageOrigins' => self::trustedImageOrigins(),
        ];
    }
}
