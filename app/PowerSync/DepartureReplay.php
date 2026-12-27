<?php

namespace App\PowerSync;

use App\Actions\PowerSync\ApplyPassengerPowerSyncCrudAction;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\Voyages\VoyageDeletionData;
use App\Enums\VoyageStatus;
use App\Models\Trip;
use App\Models\Voyage;
use App\Support\Bookings\BookingLock;
use App\Support\Voyages\VoyageAlias;
use App\Support\Voyages\VoyageCreation;
use App\Support\Voyages\VoyageLifecycle;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Optional;

/**
 * What a batch still says about a departure that was deleted since, or deleted and created again: a device whose
 * upload got no answer sends it all again, and it must not undo what staff did meanwhile.
 *
 * Someone who boarded never disappears. As soon as the batch holds a guest who was never deleted, or a trip that
 * really left, the departure comes back for them. A departure that a device deletes stays for the guests that its staff
 * did not see.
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
    public function __construct(
        private readonly array $crud,
        private readonly string $userId,
        private readonly UploadWarnings $uploadWarnings,
    ) {}

    /**
     * Whether to leave the entry out. Staff read nothing about it, except when guests keep a departure that they
     * deleted. Otherwise, the departure that it needs is there if it can be. Must run in the transaction of the entry,
     * before anything checks it. Someone who does not manage the program gets the same answer as for a departure that
     * never existed.
     *
     * @throws ValidationException when a deletion does not say correctly who staff saw on board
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

        $departureId = VoyageAlias::voyageId($voyageId);

        // Whoever boards while another device deletes the departure waits, then brings it back, and the other way round.
        if ($entry->type !== PowerSyncCrudType::Voyages || $entry->op === PowerSyncCrudEntryData::OP_DELETE) {
            BookingLock::trips(Voyage::query()->whereKey($departureId)->value('trip_id'));
        }

        if ($entry->op === PowerSyncCrudEntryData::OP_DELETE) {
            return $this->isKept($position, $entry, $departureId);
        }

        if (Voyage::query()->whereKey($departureId)->exists()) {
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
     * Whether the departure stays although the device deletes it, because other people count on it: someone boarded on
     * it whom staff did not see, or it is not the one that the device deleted. Whoever staff saw on board leaves it.
     * Must run under the lock of the trip.
     *
     * @throws ValidationException
     */
    private function isKept(int $position, PowerSyncCrudEntryData $entry, string $departureId): bool
    {
        $voyage = Voyage::query()->whereKey($departureId)->first();

        if ($voyage?->program?->userCanManage($this->userId) !== true) {
            return false;
        }

        // The device created it again after this deletion, and the server knows: the deletion was applied before.
        if (array_any(
            array_slice($this->crud, $position + 1),
            fn (mixed $later): bool => $this->isCreationOf($entry->id, $later) && $this->knownCreation($later) !== null,
        )) {
            return true;
        }

        $isOfAnother = $departureId !== $entry->id || $this->hasJoinedAnother($position, $entry->id);
        $seenIds = VoyageDeletionData::validateAndCreate($entry->data ?? [])->seen_passenger_ids;

        // Queued before the app said who staff saw: only a batch that also creates the departure tells.
        if ($seenIds === null || $seenIds instanceof Optional) {
            return $isOfAnother || ($this->lastCreation($position, $entry->id) !== null
                && $voyage->passengers()->whereKeyNot($this->idsSent($this->crud, PowerSyncCrudType::Passengers, $entry->id))->exists());
        }

        $isUnseenOnBoard = $voyage->passengers()->whereKeyNot($seenIds)->exists();

        // Deleted with everyone on it, or refused.
        if (! $isOfAnother && (! $isUnseenOnBoard || VoyageLifecycle::deletionBlock($voyage) !== null)) {
            return false;
        }

        foreach ($voyage->passengers()->whereKey($seenIds)->pluck('id') as $id) {
            ApplyPassengerPowerSyncCrudAction::run(
                new PowerSyncCrudEntryData(PowerSyncCrudEntryData::OP_DELETE, PowerSyncCrudType::Passengers, $id, null),
                $this->userId,
            );
        }

        if ($isUnseenOnBoard) {
            $this->uploadWarnings->add(
                __('Guests had boarded this departure from another device. It is not deleted, and they stay on its manifest. If nobody is on board, delete it again.'),
            );
        }

        return true;
    }

    /**
     * Whether the departure that the device created earlier in the batch is not the one on the server: another device
     * had created it before, or has since.
     */
    private function hasJoinedAnother(int $position, string $voyageId): bool
    {
        $created = $this->lastCreation($position, $voyageId);
        $creation = $created === null ? null : $this->knownCreation($created);

        return $creation !== null && $creation->created_voyage_id !== $voyageId;
    }

    /**
     * Whether the rest of the batch, up to the deletion of the departure by the device itself, holds something that
     * nobody deleted: a guest, or a start that the server never saw. A check-in alone is nobody.
     */
    private function isNeeded(int $position, string $voyageId, Trip $trip): bool
    {
        $rest = $this->restUntilDeletion($position, $voyageId);

        return $this->hasLeft($rest, $voyageId, $trip) || array_any(
            $this->idsSent($rest, PowerSyncCrudType::Passengers, $voyageId),
            fn (string $id): bool => ! $this->isDeletedLater($position, PowerSyncCrudType::Passengers, $id)
                && ! DeletedRows::has(PowerSyncCrudType::Passengers, $id),
        );
    }

    /**
     * @return list<mixed>
     */
    private function restUntilDeletion(int $position, string $voyageId): array
    {
        $rest = array_slice($this->crud, $position);
        $deletedAt = array_find_key(
            $rest,
            fn (mixed $entry): bool => $this->isAbout($voyageId, $entry, PowerSyncCrudEntryData::OP_DELETE),
        );

        return array_slice($rest, 0, $deletedAt);
    }

    /**
     * Whether the entries hold a start that the server never saw.
     *
     * @param  list<mixed>  $crud
     */
    private function hasLeft(array $crud, string $voyageId, Trip $trip): bool
    {
        $status = null;
        $startedAt = null;

        foreach ($crud as $entry) {
            if ($this->isAbout($voyageId, $entry, PowerSyncCrudEntryData::OP_PATCH)) {
                $status = $entry['data']['status'] ?? $status;
                $startedAt = ($entry['data']['status'] ?? null) === VoyageStatus::Underway->value
                    ? $entry['data']['started_at'] ?? null
                    : $startedAt;
            }
        }

        return in_array($status, [VoyageStatus::Underway->value, VoyageStatus::Completed->value], true)
            && is_string($startedAt)
            && ! VoyageCreation::hasStartedAt((string) $trip->getKey(), $startedAt);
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

        $rest = $this->restUntilDeletion($position, $voyageId);

        // The boat really left, and cannot leave without the boats and guides deleted with the departure.
        if ($this->hasLeft($rest, $voyageId, $trip)) {
            DeletedRows::forgetLastDeletedCrew([
                ...$this->idsSent($rest, PowerSyncCrudType::VoyageBoat, $voyageId),
                ...$this->idsSent($rest, PowerSyncCrudType::VoyageGuide, $voyageId),
            ]);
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
    private function idsSent(array $crud, PowerSyncCrudType $type, string $voyageId): array
    {
        $creations = array_filter($crud, static fn (mixed $entry): bool => is_array($entry)
            && ($entry['type'] ?? null) === $type->value
            && ($entry['op'] ?? null) === PowerSyncCrudEntryData::OP_PUT
            && ($entry['data']['voyage_id'] ?? null) === $voyageId);

        return array_values(array_filter(array_column($creations, 'id'), is_string(...)));
    }

    private function isDeletedLater(int $position, PowerSyncCrudType $type, string $id): bool
    {
        return array_any(array_slice($this->crud, $position + 1), static fn (mixed $later): bool => is_array($later)
            && ($later['type'] ?? null) === $type->value
            && ($later['op'] ?? null) === PowerSyncCrudEntryData::OP_DELETE
            && ($later['id'] ?? null) === $id);
    }
}
