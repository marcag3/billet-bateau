<?php

namespace App\Data\PowerSync\WaterRoutes;

use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Optional;

/**
 * Preparation of the passengers and safety briefing, included in the total duration of a water route.
 */
final class WaterRoutePreparation
{
    private const int DEFAULT_MINUTES = 15;

    /**
     * A time that the device did not send is never a reason to refuse its write: it may be an old one, from
     * before this setting. The saved time gives way to the default when it no longer fits in the total.
     *
     * @throws ValidationException
     */
    public static function resolve(int|Optional|null $sent, ?int $saved, int $totalMinutes): int
    {
        if (is_int($sent)) {
            if ($sent >= $totalMinutes) {
                throw ValidationException::withMessages([
                    'preparation_minutes' => __('The preparation time must be shorter than the total duration.'),
                ]);
            }

            return $sent;
        }

        if ($saved !== null && $saved < $totalMinutes) {
            return $saved;
        }

        return $totalMinutes > self::DEFAULT_MINUTES ? self::DEFAULT_MINUTES : 0;
    }
}
