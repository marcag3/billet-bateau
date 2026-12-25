<?php

namespace App\Data\PowerSync;

use Spatie\LaravelData\Data;

final class PowerSyncUploadEntryResultData extends Data
{
    /**
     * @param  ?array<string, list<string>>  $errors
     * @param  ?list<string>  $warnings  What staff should know about an applied entry.
     */
    public function __construct(
        public string $id,
        public ?string $type,
        public ?string $op,
        public PowerSyncUploadEntryStatus $status,
        public ?array $errors = null,
        public ?array $warnings = null,
    ) {}

    /**
     * @param  list<string>  $warnings
     */
    public static function applied(
        string $id,
        ?string $type,
        ?string $op,
        array $warnings = [],
    ): self {
        return new self(
            id: $id,
            type: $type,
            op: $op,
            status: PowerSyncUploadEntryStatus::Applied,
            warnings: $warnings === [] ? null : $warnings,
        );
    }

    public function withWarning(string $warning): self
    {
        return self::applied($this->id, $this->type, $this->op, [...$this->warnings ?? [], $warning]);
    }

    /**
     * @param  array<string, list<string>>  $errors
     */
    public static function rejected(
        string $id,
        ?string $type,
        ?string $op,
        array $errors,
    ): self {
        return new self(
            id: $id,
            type: $type,
            op: $op,
            status: PowerSyncUploadEntryStatus::Rejected,
            errors: $errors,
        );
    }
}
