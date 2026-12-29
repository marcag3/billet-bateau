<?php

namespace App\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Support\Voyages\VoyageAlias;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The program that an action is about, for the journal. Read before its changes are applied: a deletion leaves no row to
 * tell it.
 */
final class ChangedProgram
{
    /** The tables whose new rows name their parent rather than their program: its column, and its table. */
    private const array PARENTS = [
        PowerSyncCrudType::BookingTickets->value => ['booking_id', 'bookings'],
        PowerSyncCrudType::Passengers->value => ['voyage_id', 'voyages'],
        PowerSyncCrudType::VoyageBoat->value => ['voyage_id', 'voyages'],
        PowerSyncCrudType::VoyageGuide->value => ['voyage_id', 'voyages'],
        PowerSyncCrudType::TemplateDaySlots->value => ['template_day_id', 'template_days'],
    ];

    /**
     * An action is made in one program: the first change that tells it counts for all, such as a new booking for its
     * tickets.
     *
     * @param  list<UploadChange>  $changes  Of one action.
     * @return string|null Null when the server has no such program, or when an app not updated yet does not name it and its
     *                     row is gone.
     */
    public static function idOf(array $changes): ?string
    {
        foreach ($changes as $change) {
            $id = ($change->entry === null ? null : self::ofRow($change->entry)) ?? self::existing($change->namedProgramId());

            if ($id !== null) {
                return $id;
            }
        }

        return null;
    }

    /**
     * From the row of the change, or from its parent for a new one.
     */
    private static function ofRow(PowerSyncCrudEntryData $entry): ?string
    {
        if ($entry->type === PowerSyncCrudType::Programs) {
            return null;
        }

        [$parentColumn, $parentTable] = self::PARENTS[$entry->type->value] ?? [null, null];

        return self::read($entry->type->value, $entry->id)
            ?? ($parentTable === null ? null : self::read($parentTable, $entry->data[$parentColumn] ?? null));
    }

    private static function read(string $table, mixed $id): ?string
    {
        if (! Str::isUlid($id)) {
            return null;
        }

        return DB::table($table)
            ->where('id', $table === PowerSyncCrudType::Voyages->value ? VoyageAlias::voyageId($id) : $id)
            ->value('program_id');
    }

    private static function existing(?string $programId): ?string
    {
        return $programId === null ? null : DB::table('programs')->where('id', $programId)->value('id');
    }
}
