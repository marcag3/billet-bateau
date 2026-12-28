<?php

namespace App\PowerSync;

use App\Data\PowerSync\PowerSyncUploadEntryResultData;

/**
 * The answer to one change of an upload. It is final once nothing is left to follow up.
 *
 * @phpstan-import-type Key from UploadJournal
 */
final readonly class UploadOutcome
{
    /**
     * @param  Key|null  $key  Where the journal keeps it.
     */
    public function __construct(
        public PowerSyncUploadEntryResultData $result,
        public ?UploadFollowUp $followUp = null,
        public ?array $key = null,
    ) {}
}
