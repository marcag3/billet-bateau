<?php

namespace App\PowerSync;

use App\Actions\PowerSync\ApplyPassengerPowerSyncCrudAction;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\Voyages\VoyageDeletionData;
use App\Enums\VoyageStatus;
use App\Models\Trip;
use App\Models\Voyage;
use App\Models\WaterRoute;
use App\Support\Bookings\BookingLock;
use App\Support\Voyages\VoyageAlias;
use App\Support\Voyages\VoyageCreation;
use App\Support\Voyages\VoyageLifecycle;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Optional;

/**
 * Departures that one device deletes while another counts on them.
 *
 * Someone who boarded never disappears. When a guest, or a trip that really left, reaches the server after another
 * device deleted the departure, it comes back for them. A departure that a device deletes stays for the guests that its
 * staff did not see.
 *
 * One for each batch, which says what the device knows of the departure. The entries that the server had received before
 * are in it too, and never asked about.
 *
 * @phpstan-import-type Creation from VoyageCreation
 */
final class DeletedDepartures
{
    /**
     * @param  list<mixed>  $crud
     */
    public function __construct(
        private readonly array $crud,
        private readonly string $userId,
        private readonly UploadWarnings $uploadWarnings,
        private readonly PowerSyncUploadRouter $router,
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

        if ($this->isCreationOf($voyageId, $this->crud[$position]) || Voyage::query()->whereKey($departureId)->exists()) {
            return false;
        }

        $creation = VoyageCreation::ofVoyage($voyageId);
        $trip = $creation === null ? null : Trip::query()->whereKey($creation->trip_id)->first();

        if ($trip === null || $trip->program?->userCanManage($this->userId) !== true) {
            return false;
        }

        // Another device may be creating the departure, or bringing it back.
        BookingLock::trips($trip->getKey());
        $departure = $trip->currentVoyage();

        if ($departure === null) {
            if (! $this->isNeeded($position, $entry, $voyageId)) {
                // The device takes it back itself.
                return $this->isDeletedLater($position, $entry->type, $entry->id);
            }

            $departure = $this->bringBack($creation, $position, $voyageId, $trip);
        }

        if ($departure !== null && $departure->getKey() !== $voyageId) {
            VoyageAlias::remember($voyageId, $departure);
        }

        return false;
    }

    /**
     * Keeps the creation of a departure that is refused with the rest of its action, such as a start with a boat that is
     * gone. A guest who boarded on it, in this action or a later one, then brings it back like a deleted one.
     */
    public function rememberRefusedCreation(int $position): void
    {
        $entry = $this->crud[$position];
        $id = $entry['id'] ?? null;
        $data = $entry['data'] ?? null;

        if (! is_string($id) || ! is_array($data) || ! $this->isCreationOf($id, $entry)) {
            return;
        }

        $trip = Str::isUlid($data['trip_id'] ?? null) ? Trip::query()->whereKey($data['trip_id'])->first() : null;
        $route = Str::isUlid($data['water_route_id'] ?? null) ? WaterRoute::query()->whereKey($data['water_route_id'])->first() : null;

        if (
            $trip?->program?->userCanManage($this->userId) !== true
            || $route?->program_id !== $trip->program_id
            // The id belongs to the departure of another trip.
            || ($id !== $trip->getKey() && Trip::query()->whereKey($id)->exists())
        ) {
            return;
        }

        $creationId = $data['creation_id'] ?? null;

        BookingLock::trips($trip->getKey());
        VoyageCreation::remember(
            Str::isUlid($creationId) ? $creationId : (string) Str::ulid(),
            $id,
            $trip->getKey(),
            $route->getKey(),
            null,
        );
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
                __('Guests had boarded this voyage from another device. It is not deleted, and only they stay on its manifest. If nobody is on board, delete it again.'),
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
     * Whether the rest of the batch, up to the deletion of the departure by the device itself, holds a guest or a start.
     * A change of the departure alone brings nothing back: only a batch that also creates it says which boat had left.
     */
    private function isNeeded(int $position, PowerSyncCrudEntryData $entry, string $voyageId): bool
    {
        if ($entry->type === PowerSyncCrudType::Voyages && $this->lastCreation($position, $voyageId) === null) {
            return false;
        }

        $rest = $this->restUntilDeletion($position, $voyageId);

        return $this->hasLeft($rest, $voyageId) || array_any(
            $this->idsSent($rest, PowerSyncCrudType::Passengers, $voyageId),
            fn (string $id): bool => ! $this->isDeletedLater($position, PowerSyncCrudType::Passengers, $id),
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
     * Whether the boat has left once the entries are applied.
     *
     * @param  list<mixed>  $crud
     */
    private function hasLeft(array $crud, string $voyageId): bool
    {
        $status = null;

        foreach ($crud as $entry) {
            if ($this->isAbout($voyageId, $entry, PowerSyncCrudEntryData::OP_PATCH)) {
                $status = $entry['data']['status'] ?? $status;
            }
        }

        return in_array($status, [VoyageStatus::Underway->value, VoyageStatus::Completed->value], true);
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

        if ($this->hasLeft($this->restUntilDeletion($position, $voyageId), $voyageId)) {
            $this->putCrewBack($position, $voyageId);
        }

        $created = $this->lastCreation($position, $voyageId);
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
     * The boat really left, and cannot leave without the boats and guides deleted with the departure. Those that the
     * batch still adds after this entry are not concerned. One that is no longer in the program is left out: it must not
     * hold back the guest or the start that needs the departure.
     */
    private function putCrewBack(int $position, string $voyageId): void
    {
        $sent = array_slice($this->crud, 0, $position);
        $deletedIds = DeletedRows::forgetLastDeletedCrew([
            ...$this->idsSent($sent, PowerSyncCrudType::VoyageBoat, $voyageId),
            ...$this->idsSent($sent, PowerSyncCrudType::VoyageGuide, $voyageId),
        ]);

        foreach ($sent as $entry) {
            if (is_array($entry) && ($entry['op'] ?? null) === PowerSyncCrudEntryData::OP_PUT && in_array($entry['id'] ?? null, $deletedIds, true)) {
                try {
                    DB::transaction(fn () => $this->router->apply(PowerSyncCrudEntryData::validateAndCreate($entry), $this->userId));
                } catch (ValidationException) {
                    continue;
                }
            }
        }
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
