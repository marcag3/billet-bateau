<?php

declare(strict_types=1);

namespace App\Support;

final class UrlOrigin
{
    /**
     * Scheme, host and port of an address, or null when it is not a complete one.
     */
    public static function of(string $url): ?string
    {
        $parts = parse_url($url);
        if ($parts === false || ! isset($parts['scheme'], $parts['host'])) {
            return null;
        }

        $origin = $parts['scheme'].'://'.$parts['host'];
        if (isset($parts['port'])) {
            $origin .= ':'.$parts['port'];
        }

        return $origin;
    }
}
