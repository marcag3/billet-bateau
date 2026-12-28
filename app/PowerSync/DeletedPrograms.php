<?php

namespace App\PowerSync;

use Illuminate\Support\Facades\DB;

/**
 * The programs that were on the server and were deleted, whatever deleted them: the trigger `remember_deleted_program` of
 * the database fills the table. Only their id and the time, as the deletion must leave nothing of what they held. Kept
 * forever, as a device may reconnect very late.
 */
final class DeletedPrograms
{
    /**
     * @param  list<string>  $ids
     */
    public static function includeAny(array $ids): bool
    {
        return DB::table('deleted_programs')->whereIn('id', $ids)->exists();
    }
}
