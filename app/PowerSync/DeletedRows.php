<?php

namespace App\PowerSync;

use Illuminate\Support\Facades\DB;

/**
 * The ids of the passengers, check-ins, tickets, and boats and guides of departures that were deleted, whatever
 * deleted them: a trigger of the database fills the table. A device whose upload got no answer sends its creations
 * again, and these must not come back. Kept forever: a device may reconnect very late.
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
}
