<?php

namespace App\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * One change of an upload, as it was received.
 *
 * @phpstan-import-type Key from UploadJournal
 */
final readonly class UploadChange
{
    /**
     * @param  int  $position  Its place in the whole upload.
     * @param  ?PowerSyncCrudEntryData  $entry  Null for one that is not even a change, or whose table is unknown.
     * @param  ?ValidationException  $invalidity  Why it is null.
     * @param  Key|null  $key  Where the journal keeps it.
     */
    private function __construct(
        public int $position,
        public mixed $payload,
        public ?PowerSyncCrudEntryData $entry,
        public ?ValidationException $invalidity,
        public ?array $key,
    ) {}

    public static function from(int $position, mixed $payload, ?UploadJournal $journal): self
    {
        try {
            if (! is_array($payload)) {
                throw ValidationException::withMessages(['crud' => __('Each upload entry must be an object.')]);
            }

            return new self($position, $payload, PowerSyncCrudEntryData::validateAndCreate($payload), null, $journal?->key($payload));
        } catch (ValidationException $exception) {
            return new self($position, $payload, null, $exception, null);
        }
    }

    /**
     * The number that the device gives to all the changes of one action. Null without one: it is then alone.
     */
    public function transactionId(): ?int
    {
        $id = is_array($this->payload) ? $this->payload['tx_id'] ?? null : null;

        return is_int($id) && $id >= 0 ? $id : null;
    }

    public function creates(PowerSyncCrudType $type): bool
    {
        return $this->entry?->type === $type && $this->entry->op === PowerSyncCrudEntryData::OP_PUT;
    }

    /**
     * The program that the device names, which may not be on the server. Most new rows have it in their data, even a
     * boarding, which has no such column. Null when the change does not tell, such as a ticket added alone.
     */
    public function namedProgramId(): ?string
    {
        $id = $this->entry?->type === PowerSyncCrudType::Programs ? $this->entry->id : $this->entry->data['program_id'] ?? null;

        return Str::isUlid($id) ? $id : null;
    }

    /**
     * A text of the change, whether it is valid or not. Empty without one.
     */
    public function text(string $name): string
    {
        $value = is_array($this->payload) ? $this->payload[$name] ?? null : null;

        return is_string($value) ? $value : '';
    }
}
