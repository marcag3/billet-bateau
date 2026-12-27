<?php

namespace App\PowerSync;

use Illuminate\Support\Facades\DB;

/**
 * The ids of the passengers, check-ins, tickets, and boats and guides of departures that were deleted, whatever
 * deleted them: a trigger of the database fills the table. A device whose upload got no answer sends its creations
 * again, and these must not come back. Kept forever, except for a trip that really left: a device may reconnect very late.
 *
 * A departure is not there, because its id is used again: see `App\Support\Voyages\VoyageCreation`.
 */
final class DeletedRows
{
    /**
     * Call it after the read that did not find the row. A deletion and its trace are committed together, so no lock
     * is needed: whoever misses a row that was deleted finds its trace.
     */
    public static function has(PowerSyncCrudType $type, string $id): bool
    {
        return DB::table('deleted_rows')->where('table_name', $type->value)->where('id', $id)->exists();
    }

    /**
     * Lets the boats and guides deleted with their departure be created again. Nothing can leave a departure after its
     * deletion, so whatever was deleted earlier than the last of them had been taken off by staff, and stays off. The
     * table keeps whole seconds: a boat taken off in the second of the deletion comes back too. Must run under the lock
     * of the trip.
     *
     * @param  list<string>  $ids  Of `voyage_boat` and `voyage_guide`, all of one departure.
     */
    public static function forgetLastDeletedCrew(array $ids): void
    {
        $crew = DB::table('deleted_rows')
            ->whereIn('table_name', [PowerSyncCrudType::VoyageBoat->value, PowerSyncCrudType::VoyageGuide->value])
            ->whereIn('id', $ids);

        $crew->clone()->where('deleted_at', $crew->clone()->max('deleted_at'))->delete();
    }
}
