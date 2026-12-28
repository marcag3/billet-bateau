<?php

namespace App\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Support\Voyages\VoyageAlias;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The program that a change is about, for the journal. Read before the change is applied: a deletion leaves no row to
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
     * A change that does not tell its program has the one of the rest of its action, such as the ticket of a new booking.
     *
     * @param  non-empty-list<UploadChange>  $changes  Of one action.
     * @return array<int, string|null> By position. Null when the server has no such program: it then has no guest to name.
     */
    public static function ofEach(array $changes): array
    {
        $ids = [];

        foreach ($changes as $change) {
            $ids[$change->position] = $change->entry === null || $change->key === null ? null : self::of($change->entry);
        }

        $ofAction = array_find($ids, static fn (?string $id): bool => $id !== null);

        return array_map(static fn (?string $id): ?string => $id ?? $ofAction, $ids);
    }

    private static function of(PowerSyncCrudEntryData $entry): ?string
    {
        if ($entry->type === PowerSyncCrudType::Programs) {
            return self::existing($entry->id);
        }

        [$parentColumn, $parentTable] = self::PARENTS[$entry->type->value] ?? [null, null];

        return self::ofRow($entry->type->value, $entry->id)
            ?? ($parentTable === null ? null : self::ofRow($parentTable, $entry->data[$parentColumn] ?? null))
            ?? self::existing($entry->data['program_id'] ?? null);
    }

    private static function ofRow(string $table, mixed $id): ?string
    {
        if (! Str::isUlid($id)) {
            return null;
        }

        return DB::table($table)
            ->where('id', $table === PowerSyncCrudType::Voyages->value ? VoyageAlias::voyageId($id) : $id)
            ->value('program_id');
    }

    private static function existing(mixed $programId): ?string
    {
        return Str::isUlid($programId) ? DB::table('programs')->where('id', $programId)->value('id') : null;
    }
}
