<?php

namespace App\Support\Voyages;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Models\Voyage;
use App\PowerSync\PowerSyncCrudType;
use Illuminate\Support\Facades\DB;

/**
 * A trip has one departure, but two devices offline may each create it under their own id. The first to
 * sync gives the departure its id. The id of the other becomes an alias: everything that device sends
 * about its own departure, now or in a later batch, applies to the one on the server.
 */
final class VoyageAlias
{
    /**
     * Must run under the lock of the trip.
     */
    public static function remember(string $id, Voyage $voyage): void
    {
        DB::table('voyage_aliases')->insertOrIgnore([
            'id' => $id,
            'voyage_id' => $voyage->getKey(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public static function resolve(PowerSyncCrudEntryData $entry): PowerSyncCrudEntryData
    {
        if ($entry->type === PowerSyncCrudType::Voyages) {
            // The device takes back the departure it created. The one on the server holds the guests of
            // other devices, so it stays.
            return $entry->op === PowerSyncCrudEntryData::OP_DELETE
                ? $entry
                : new PowerSyncCrudEntryData($entry->op, $entry->type, self::voyageId($entry->id), $entry->data);
        }

        $voyageId = $entry->data['voyage_id'] ?? null;

        if (! is_string($voyageId)) {
            return $entry;
        }

        return new PowerSyncCrudEntryData($entry->op, $entry->type, $entry->id, [
            ...$entry->data ?? [],
            'voyage_id' => self::voyageId($voyageId),
        ]);
    }

    private static function voyageId(string $id): string
    {
        return (string) (DB::table('voyage_aliases')->where('id', $id)->value('voyage_id') ?? $id);
    }
}
