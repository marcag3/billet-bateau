<?php

declare(strict_types=1);

namespace App\Support\Media;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The rows whose `banner_object_key` column names an uploaded file.
 *
 * Keys are compared without their case, because {@see ImageUpload::OBJECT_KEY_REGEX} accepts any.
 */
final class BannerReferences
{
    /**
     * Each table, with the column that holds the program of its rows.
     *
     * @var array<string, string>
     */
    private const PROGRAM_COLUMNS = [
        'programs' => 'id',
        'products' => 'program_id',
        'boat_types' => 'program_id',
    ];

    public function isUsed(string $objectKey): bool
    {
        return $this->isReferenced($objectKey);
    }

    public function isUsedByAnotherProgram(string $objectKey, string $programId): bool
    {
        return $this->isReferenced($objectKey, exceptProgramId: $programId);
    }

    /**
     * @param  list<string>  $objectKeys
     * @return list<string>
     */
    public function unused(array $objectKeys): array
    {
        $usedKeys = [];

        foreach (array_keys(self::PROGRAM_COLUMNS) as $table) {
            foreach (DB::table($table)->whereNotNull('banner_object_key')->pluck('banner_object_key') as $usedKey) {
                $usedKeys[Str::lower((string) $usedKey)] = true;
            }
        }

        return array_values(array_filter(
            $objectKeys,
            static fn (string $objectKey): bool => ! isset($usedKeys[Str::lower($objectKey)]),
        ));
    }

    private function isReferenced(string $objectKey, ?string $exceptProgramId = null): bool
    {
        return array_any(
            self::PROGRAM_COLUMNS,
            static fn (string $programColumn, string $table): bool => DB::table($table)
                ->whereRaw('lower(banner_object_key) = ?', [Str::lower($objectKey)])
                ->when($exceptProgramId !== null, static fn ($query) => $query->where($programColumn, '!=', $exceptProgramId))
                ->exists(),
        );
    }
}
