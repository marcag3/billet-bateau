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
     * @param  mixed  $refusedChange  What the journal must keep of the change, as it was received. Null when it was accepted.
     * @param  ?string  $programId  Of the action: see {@see ChangedProgram}.
     */
    public function __construct(
        public PowerSyncUploadEntryResultData $result,
        public ?UploadFollowUp $followUp = null,
        public ?array $key = null,
        public mixed $refusedChange = null,
        public ?string $programId = null,
    ) {}

    public function inProgram(?string $programId): self
    {
        return new self($this->result, $this->followUp, $this->key, $this->refusedChange, $programId);
    }
}
