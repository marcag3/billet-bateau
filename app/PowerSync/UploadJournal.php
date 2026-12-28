<?php

namespace App\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\PowerSyncUploadEntryResultData;
use App\Data\PowerSync\PowerSyncUploadEntryStatus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Every change that the server has received, with the answer it gave. A device whose upload got no answer sends it all
 * again: a change found here is not applied twice, whatever happened since, and gets the same answer.
 *
 * PowerSync numbers the changes of a device (`op_id`), and the app names the device (`client_id`). Neither starts over
 * when the local data is cleared. A device restored from a backup may use a number twice, though: the fingerprint
 * tells the two changes apart, so that none is lost.
 *
 * Kept forever: a device may reconnect very late. Only the text of the answers goes with the program, because it may name
 * a guest: the trigger `empty_upload_answers` of the database empties it, whatever deletes the program. A device that
 * sends the change again then only learns whether it was accepted.
 *
 * @phpstan-type Key array{user_id: string, client_id: string, op_id: int, fingerprint: string}
 */
final readonly class UploadJournal
{
    private const string TABLE = 'upload_journal';

    private function __construct(private string $userId, private string $clientId) {}

    /**
     * Null for an app not updated yet, which does not name its device: nothing then tells what was sent again.
     */
    public static function of(string $userId, mixed $clientId): ?self
    {
        return is_string($clientId) && preg_match('/^[\x21-\x7E]{1,64}$/D', $clientId) === 1
            ? new self($userId, $clientId)
            : null;
    }

    /**
     * @param  array<string, mixed>  $payload  The entry as it was received.
     * @return Key|null Null without a number.
     */
    public function key(array $payload): ?array
    {
        $opId = $payload['op_id'] ?? null;

        if (! is_int($opId) || $opId < 0) {
            return null;
        }

        $data = $payload['data'] ?? null;

        if (is_array($data)) {
            ksort($data);
        }

        return [
            'user_id' => $this->userId,
            'client_id' => $this->clientId,
            'op_id' => $opId,
            'fingerprint' => hash('sha256', serialize([$payload['type'] ?? null, $payload['op'] ?? null, $payload['id'] ?? null, $data])),
        ];
    }

    /**
     * Whether the change is new. Must run first in the transaction that applies it: the same change received at the same
     * moment then waits for the end of this transaction, before it learns that it is known.
     *
     * @param  Key  $key
     * @param  ?string  $programId  Whose deletion empties the answer: see {@see ChangedProgram}.
     */
    public static function claim(array $key, PowerSyncCrudEntryData $entry, mixed $txId, ?string $programId): bool
    {
        $isNew = DB::table(self::TABLE)->insertOrIgnore([
            ...$key,
            'tx_id' => is_int($txId) && $txId >= 0 ? $txId : null,
            'type' => $entry->type->value,
            'op' => $entry->op,
            'row_id' => $entry->id,
            'program_id' => $programId,
        ]) === 1;

        if ($isNew && DB::table(self::TABLE)
            ->where(array_diff_key($key, ['fingerprint' => true]))
            ->whereNot('fingerprint', $key['fingerprint'])
            ->exists()) {
            Log::error('PowerSync upload number used for two changes: both are applied.', [
                ...$key,
                'type' => $entry->type->value,
                'op' => $entry->op,
                'row_id' => $entry->id,
            ]);
        }

        return $isNew;
    }

    /**
     * @param  Key  $key
     */
    public static function find(array $key, bool $isLocked = false): UploadOutcome
    {
        /** @var object{type: string, op: string, row_id: string, status: string, errors: ?string, warnings: ?string, follow_up: ?string} $row */
        $row = DB::table(self::TABLE)->where($key)->when($isLocked, static fn ($query) => $query->lockForUpdate())->sole();
        $decode = static fn (?string $json): ?array => $json === null ? null : json_decode($json, true, flags: JSON_THROW_ON_ERROR);

        return new UploadOutcome(
            new PowerSyncUploadEntryResultData(
                id: $row->row_id,
                type: $row->type,
                op: $row->op,
                status: PowerSyncUploadEntryStatus::from($row->status),
                errors: $decode($row->errors),
                warnings: $decode($row->warnings),
            ),
            $row->follow_up === null ? null : UploadFollowUp::fromJson($row->follow_up),
            $key,
        );
    }

    /**
     * Keeps the answer, and what is left to do before it is final. A change without a number leaves no trace. Must run
     * last in its transaction.
     */
    public static function record(UploadOutcome $outcome): void
    {
        if ($outcome->key === null) {
            return;
        }

        $result = $outcome->result;
        $line = DB::table(self::TABLE)->where($outcome->key);
        $isTextKept = ($result->errors ?? $result->warnings) !== null && self::holdProgram($line->clone()->value('program_id'));
        $encode = static fn (?array $text): ?string => $isTextKept && $text !== null ? json_encode($text, JSON_THROW_ON_ERROR) : null;

        $line->update([
            'status' => $result->status->value,
            'errors' => $encode($result->errors),
            'warnings' => $encode($result->warnings),
            'follow_up' => $outcome->followUp?->toJson(),
        ]);
    }

    /**
     * Whether a text about the program may be written: a deletion then waits for the end of the transaction, and empties it.
     * False when the program is deleted, or being deleted. Not waiting to know which avoids a deadlock, as the deletion may
     * itself wait for the rows that this transaction changed. If it is refused in the end, the journal only lacks a text.
     */
    private static function holdProgram(?string $programId): bool
    {
        return $programId === null
            || DB::table('programs')->where('id', $programId)->lock('for key share skip locked')->exists();
    }
}
