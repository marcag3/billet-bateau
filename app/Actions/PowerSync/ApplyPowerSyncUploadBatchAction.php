<?php

namespace App\Actions\PowerSync;

use App\Data\PowerSync\PowerSyncUploadBatchResultData;
use App\PowerSync\DeletedDepartures;
use App\PowerSync\ModifiedBookings;
use App\PowerSync\PowerSyncCrudType;
use App\PowerSync\UploadChange;
use App\PowerSync\UploadJournal;
use App\PowerSync\UploadWarnings;
use Lorisleiva\Actions\Concerns\AsAction;
use Throwable;

final class ApplyPowerSyncUploadBatchAction
{
    use AsAction;

    public function __construct(
        private readonly ModifiedBookings $modifiedBookings,
        private readonly UploadWarnings $uploadWarnings,
        private readonly ApplyPowerSyncTransactionAction $applyTransaction,
        private readonly FollowUpPowerSyncUploadBatchAction $followUp,
    ) {}

    /**
     * Applies the upload one action of staff at a time: see {@see ApplyPowerSyncTransactionAction}.
     *
     * Only an action that can never succeed is rejected, because the client then drops it. Any other
     * failure (database down, deadlock, ...) escapes as a 5xx, so the client keeps its queue and
     * sends the whole batch again. {@see UploadJournal} then gives the answers of the entries that were
     * received before, without applying them again.
     *
     * @param  array<string, mixed>  $payload
     */
    public function handle(array $payload, string $userId): PowerSyncUploadBatchResultData
    {
        $crud = is_array($payload['crud'] ?? null) ? array_values($payload['crud']) : [];
        $journal = UploadJournal::of($userId, $payload['client_id'] ?? null);
        $deletedDepartures = new DeletedDepartures($crud, $userId, $this->uploadWarnings);
        $outcomes = [];
        $this->modifiedBookings->startBatch();

        try {
            foreach ($this->transactions($crud, $journal) as $changes) {
                if ($this->deleteAProgram($changes)) {
                    // Afterwards, nothing is left to tell its guests.
                    $outcomes = $this->followUp->settle($outcomes, $crud);
                }

                array_push($outcomes, ...$this->applyTransaction->handle($changes, $userId, $crud, $deletedDepartures));
            }
        } catch (Throwable $exception) {
            // The batch may stay blocked for long: the guests of what is applied are told now.
            rescue(fn () => $this->followUp->handle($outcomes, $crud));

            throw $exception;
        }

        return PowerSyncUploadBatchResultData::fromResults($this->followUp->handle($outcomes, $crud));
    }

    /**
     * @param  non-empty-list<UploadChange>  $changes
     */
    private function deleteAProgram(array $changes): bool
    {
        return array_any($changes, static fn (UploadChange $change): bool => $change->entry?->type === PowerSyncCrudType::Programs
            && $change->entry->op === 'DELETE');
    }

    /**
     * The changes that follow each other with the same number were made in one action. An app not updated yet gives most of
     * them a number each.
     *
     * @param  list<mixed>  $crud
     * @return list<non-empty-list<UploadChange>>
     */
    private function transactions(array $crud, ?UploadJournal $journal): array
    {
        $transactions = [];
        $previousId = null;

        foreach ($crud as $position => $payload) {
            $change = UploadChange::from($position, $payload, $journal);
            $id = $change->transactionId();

            if ($transactions !== [] && $id !== null && $id === $previousId) {
                $transactions[array_key_last($transactions)][] = $change;
            } else {
                $transactions[] = [$change];
            }

            $previousId = $id;
        }

        return $transactions;
    }
}
