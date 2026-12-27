<?php

namespace App\PowerSync;

use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Enums\VoyageStatus;
use App\Models\Trip;
use App\Models\Voyage;
use App\Support\Bookings\BookingLock;
use App\Support\Voyages\VoyageAlias;
use App\Support\Voyages\VoyageCreation;
use Illuminate\Support\Facades\Log;

/**
 * What a batch still says about a departure that was deleted since, or deleted and created again: a device whose
 * upload got no answer sends it all again, and it must not undo what staff did meanwhile.
 *
 * Someone who boarded never disappears. As soon as the batch holds a guest who was never deleted, or a trip that
 * really left, the departure comes back for them.
 *
 * One for each batch.
 *
 * @phpstan-import-type Creation from VoyageCreation
 */
final class DepartureReplay
{
    /** @var array<string, true> */
    private array $ignoredIds = [];

    /**
     * @param  list<mixed>  $crud
     */
    public function __construct(private readonly array $crud, private readonly string $userId) {}

    /**
     * Whether to leave the entry out, without a notice. Otherwise, the departure that it needs is there if it can be.
     * Must run in the transaction of the entry, before anything checks it. Someone who does not manage the program
     * gets the same answer as for a departure that never existed.
     */
    public function isIgnored(int $position, PowerSyncCrudEntryData $entry): bool
    {
        $voyageId = match (true) {
            $entry->type === PowerSyncCrudType::Voyages => $entry->id,
            $entry->op === PowerSyncCrudEntryData::OP_PUT => $entry->data['voyage_id'] ?? null,
            default => null,
        };

        if (! is_string($voyageId)) {
            return false;
        }

        if ($entry->op === PowerSyncCrudEntryData::OP_DELETE) {
            return $this->isDeletionOfAnother($position, $voyageId);
        }

        if (Voyage::query()->whereKey(VoyageAlias::voyageId($voyageId))->exists()) {
            return false;
        }

        $isCreation = $this->isCreationOf($voyageId, $this->crud[$position]);
        $creation = $isCreation ? $this->knownCreation($this->crud[$position]) : VoyageCreation::ofVoyage($voyageId);
        $trip = $creation === null ? null : Trip::query()->whereKey($creation->trip_id)->first();

        if ($trip === null || $trip->program?->userCanManage($this->userId) !== true) {
            return false;
        }

        // Another device may be creating the departure, or bringing it back.
        BookingLock::trips($trip->getKey());
        $departure = $trip->currentVoyage();

        if ($departure === null) {
            // A start alone brings nothing back: the departure would have no boat.
            if ($entry->op === PowerSyncCrudEntryData::OP_PATCH || ! $this->isNeeded($position, $voyageId, $trip)) {
                return $this->isIgnoredWithDeparture($position, $entry, $voyageId, $isCreation);
            }

            $departure = $this->bringBack($creation, $position, $voyageId, $trip);
        }

        if ($departure !== null && $departure->getKey() !== $voyageId) {
            VoyageAlias::remember($voyageId, $departure);
        }

        return false;
    }

    /**
     * Whether the deletion is not about the departure on the server, which other people count on. The departure that
     * the device deleted is gone already, or it did not know who boarded on it.
     */
    private function isDeletionOfAnother(int $position, string $voyageId): bool
    {
        $voyage = Voyage::query()->whereKey($voyageId)->first();

        if ($voyage?->program?->userCanManage($this->userId) !== true) {
            return false;
        }

        // The device created it again after this deletion, and the server knows: the deletion was applied before.
        if (array_any(
            array_slice($this->crud, $position + 1),
            fn (mixed $later): bool => $this->isCreationOf($voyageId, $later) && $this->knownCreation($later) !== null,
        )) {
            return true;
        }

        $created = $this->lastCreation($position, $voyageId);

        if ($created === null) {
            return false;
        }

        $creation = $this->knownCreation($created);

        return ($creation !== null && $creation->created_voyage_id !== $voyageId)
            || $voyage->passengers()->whereKeyNot($this->passengerIdsSent($this->crud, $voyageId))->exists();
    }

    /**
     * Whether the rest of the batch, up to the deletion of the departure by the device itself, holds something that
     * nobody deleted: a guest, or a start that the server never saw. A check-in alone is nobody.
     */
    private function isNeeded(int $position, string $voyageId, Trip $trip): bool
    {
        $status = null;
        $startedAt = null;
        $rest = [];

        foreach (array_slice($this->crud, $position) as $entry) {
            if ($this->isAbout($voyageId, $entry, PowerSyncCrudEntryData::OP_DELETE)) {
                break;
            }

            $rest[] = $entry;

            if ($this->isAbout($voyageId, $entry, PowerSyncCrudEntryData::OP_PATCH)) {
                $status = $entry['data']['status'] ?? $status;
                $startedAt = ($entry['data']['status'] ?? null) === VoyageStatus::Underway->value
                    ? $entry['data']['started_at'] ?? null
                    : $startedAt;
            }
        }

        $hasLeft = in_array($status, [VoyageStatus::Underway->value, VoyageStatus::Completed->value], true)
            && is_string($startedAt)
            && ! VoyageCreation::hasStartedAt((string) $trip->getKey(), $startedAt);

        return $hasLeft || array_any(
            $this->passengerIdsSent($rest, $voyageId),
            fn (string $id): bool => ! $this->isDeletedLater($position, PowerSyncCrudType::Passengers, $id)
                && ! DeletedRows::has(PowerSyncCrudType::Passengers, $id),
        );
    }

    /**
     * Whether staff have nothing to learn from this entry about a departure that stays deleted.
     */
    private function isIgnoredWithDeparture(int $position, PowerSyncCrudEntryData $entry, string $voyageId, bool $isCreation): bool
    {
        if ($isCreation) {
            $this->ignoredIds[$voyageId] = true;
        }

        return isset($this->ignoredIds[$voyageId])
            || ($entry->type !== PowerSyncCrudType::Voyages && (
                $entry->type === PowerSyncCrudType::CheckIns
                || DeletedRows::has($entry->type, $entry->id)
                || $this->isDeletedLater($position, $entry->type, $entry->id)
            ));
    }

    /**
     * @param  Creation  $creation
     */
    private function bringBack(object $creation, int $position, string $voyageId, Trip $trip): ?Voyage
    {
        $voyage = VoyageCreation::bringBack($creation, $voyageId, $trip, $this->userId);

        if ($voyage === null) {
            return null;
        }

        $created = $this->lastCreation($position + 1, $voyageId);
        $sentCreation = $created === null ? null : $this->knownCreation($created);

        if ($sentCreation !== null) {
            VoyageCreation::linkTo($sentCreation->id, $voyage);
        }

        Log::info('PowerSync upload brought a deleted departure back.', [
            'user_id' => $this->userId,
            'voyage_id' => $voyageId,
        ]);

        return $voyage;
    }

    /**
     * @phpstan-assert-if-true =array<string, mixed> $entry
     */
    private function isAbout(string $voyageId, mixed $entry, string $op): bool
    {
        return is_array($entry)
            && ($entry['type'] ?? null) === PowerSyncCrudType::Voyages->value
            && ($entry['op'] ?? null) === $op
            && ($entry['id'] ?? null) === $voyageId;
    }

    /**
     * @phpstan-assert-if-true =array<string, mixed> $entry
     */
    private function isCreationOf(string $voyageId, mixed $entry): bool
    {
        return $this->isAbout($voyageId, $entry, PowerSyncCrudEntryData::OP_PUT);
    }

    /**
     * @param  array<string, mixed>  $entry
     * @return Creation|null
     */
    private function knownCreation(array $entry): ?object
    {
        $id = $entry['data']['creation_id'] ?? null;
        $tripId = $entry['data']['trip_id'] ?? null;

        return is_string($id) && is_string($tripId) ? VoyageCreation::find($id, $tripId) : null;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function lastCreation(int $before, string $voyageId): ?array
    {
        return array_find(
            array_reverse(array_slice($this->crud, 0, $before)),
            fn (mixed $entry): bool => $this->isCreationOf($voyageId, $entry),
        );
    }

    /**
     * @param  list<mixed>  $crud
     * @return list<string>
     */
    private function passengerIdsSent(array $crud, string $voyageId): array
    {
        $passengers = array_filter($crud, static fn (mixed $entry): bool => is_array($entry)
            && ($entry['type'] ?? null) === PowerSyncCrudType::Passengers->value
            && ($entry['op'] ?? null) === PowerSyncCrudEntryData::OP_PUT
            && ($entry['data']['voyage_id'] ?? null) === $voyageId);

        return array_values(array_filter(array_column($passengers, 'id'), is_string(...)));
    }

    private function isDeletedLater(int $position, PowerSyncCrudType $type, string $id): bool
    {
        return array_any(array_slice($this->crud, $position + 1), static fn (mixed $later): bool => is_array($later)
            && ($later['type'] ?? null) === $type->value
            && ($later['op'] ?? null) === PowerSyncCrudEntryData::OP_DELETE
            && ($later['id'] ?? null) === $id);
    }
}
