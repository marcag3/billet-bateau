<?php

namespace App\Support\Voyages;

use App\Models\Trip;
use App\Models\WaterRoute;

/**
 * The route of a departure whose own was deleted: a departure always has one.
 */
final class ReplacementRoute
{
    /**
     * The route that the product of the trip has now, or any of the program. Null when the program has no other.
     *
     * @param  string  $goneId  Deleted, or about to be.
     */
    public static function find(string $goneId, ?Trip $trip, string $programId): ?WaterRoute
    {
        return WaterRoute::query()
            ->where('program_id', $programId)
            ->whereKeyNot($goneId)
            ->orderByRaw('id = ? desc', [(string) $trip?->product?->water_route_id])
            ->orderBy('name')
            ->orderBy('id')
            ->first();
    }
}
