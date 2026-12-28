<?php

namespace App\PowerSync;

use Illuminate\Support\Facades\DB;

/**
 * The ids of the boats and guides taken off departures, or deleted with them: a trigger of the database fills the table.
 * A departure that comes back because it really left needs them again. Kept forever, as a device may reconnect very late.
 */
final class DeletedRows
{
    /**
     * Forgets the boats and guides deleted with their departure, to put them back on it. Nothing can leave a departure
     * after its deletion, so whatever was deleted earlier than the last of them had been taken off by staff, and stays
     * off. The table keeps whole seconds: a boat taken off in the second of the deletion comes back too. Must run under
     * the lock of the trip.
     *
     * @param  list<string>  $ids  Of `voyage_boat` and `voyage_guide`, all of one departure.
     * @return list<string> Those to put back.
     */
    public static function forgetLastDeletedCrew(array $ids): array
    {
        $crew = DB::table('deleted_rows')
            ->whereIn('table_name', [PowerSyncCrudType::VoyageBoat->value, PowerSyncCrudType::VoyageGuide->value])
            ->whereIn('id', $ids);
        $lastDeleted = $crew->clone()->where('deleted_at', $crew->clone()->max('deleted_at'));
        $lastDeletedIds = $lastDeleted->clone()->pluck('id')->all();
        $lastDeleted->delete();

        return $lastDeletedIds;
    }
}
