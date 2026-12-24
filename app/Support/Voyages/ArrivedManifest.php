<?php

namespace App\Support\Voyages;

use App\Enums\VoyageStatus;
use App\Models\CheckIn;
use App\Models\Passenger;
use App\Models\Voyage;

/**
 * The manifest of a departure that has arrived. A device that was offline may still add whoever it
 * boarded, but nobody who was on it at the arrival can be changed or taken off.
 */
final class ArrivedManifest
{
    public static function isClosedFor(Voyage $voyage, CheckIn|Passenger $row): bool
    {
        return $voyage->status === VoyageStatus::Completed && ! self::wasAddedLate($voyage, $row);
    }

    /**
     * Whether the row reached the server after the arrival did. Compares two dates of the server, because
     * the clock of a device may be wrong: `updated_at` is when the arrival was saved, since a departure
     * that has arrived no longer changes.
     */
    public static function wasAddedLate(Voyage $voyage, CheckIn|Passenger $row): bool
    {
        return $voyage->status === VoyageStatus::Completed
            && ($row->wasRecentlyCreated || $row->created_at?->gt($voyage->updated_at));
    }
}
