<?php

declare(strict_types=1);

namespace App\Support;

use App\Support\Media\MediaConfig;

/**
 * What the pages may load, and from where. The web workers and the service worker follow the headers of their
 * own script instead, which Caddy serves.
 */
final class ContentSecurityPolicy
{
    private const string MAP_TILES = 'https://*.tile.openstreetmap.org';

    public static function headerName(): string
    {
        return config('csp.enforce') ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
    }

    public static function build(): string
    {
        $directives = [
            'default-src' => ["'self'"],
            // For SQLite, in the browsers whose workers follow the policy of the page.
            'script-src' => ["'self'", "'wasm-unsafe-eval'"],
            // Quasar and Leaflet write inline styles.
            'style-src' => ["'self'", "'unsafe-inline'"],
            'img-src' => ["'self'", 'data:', 'blob:', self::MAP_TILES, ...MediaConfig::trustedImageOrigins()],
            'connect-src' => ["'self'", ...self::connectOrigins()],
            'object-src' => ["'none'"],
            'base-uri' => ["'self'"],
            'form-action' => ["'self'"],
            // This header replaces the one of Caddy, which says the same.
            'frame-ancestors' => ["'self'"],
        ];

        return implode('; ', array_map(
            static fn (string $name, array $sources): string => $name.' '.implode(' ', $sources),
            array_keys($directives),
            $directives,
        ));
    }

    /**
     * PowerSync, the photo uploads and Sentry.
     *
     * @return list<string>
     */
    private static function connectOrigins(): array
    {
        $sync = UrlOrigin::of((string) config('powersync.public_url'));

        return array_values(array_filter([
            $sync,
            $sync === null ? null : (string) preg_replace('/^http/', 'ws', $sync),
            UrlOrigin::of((string) config('filesystems.s3_presign_endpoint')),
            UrlOrigin::of((string) config('csp.browser_sentry_dsn')),
        ]));
    }
}
