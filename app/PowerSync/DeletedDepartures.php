<?php

namespace App\PowerSync;

use App\Actions\PowerSync\ApplyPassengerPowerSyncCrudAction;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Data\PowerSync\Voyages\VoyageDeletionData;
use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Guide;
use App\Models\Trip;
use App\Models\Voyage;
use App\Models\WaterRoute;
use App\Support\Bookings\BookingLock;
use App\Support\Voyages\ReplacementRoute;
use App\Support\Voyages\VoyageAlias;
use App\Support\Voyages\VoyageLifecycle;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Optional;

/**
 * Departures that one device deletes while another counts on them, them or what they need.
 *
 * Someone who boarded never disappears, and a boat that left is a fact. When a guest or a start reaches the server after
 * another device deleted the departure, it comes back for them. A departure that left is kept without its trip, its boats
 * or its guides when they were deleted, on another route when it was its route, and staff read what is missing. A
 * departure that a device deletes stays for the guests that its staff did not see.
 *
 * One for each batch, which says what the device knows of the departure. The entries that the server had received before
 * are in it too, and never asked about.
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
    ) {}

    /**
     * The entry to apply, which names nothing that is gone when the boat left. Null to leave it out. Must run in the
     * transaction of the entry, before anything checks it.
     *
     * @throws ValidationException when a deletion does not say correctly who staff saw on board
     */
    public function prepare(int $position, PowerSyncCrudEntryData $entry): ?PowerSyncCrudEntryData
    {
        if ($this->isIgnored($position, $entry)) {
            return null;
        }

        $voyageId = $this->voyageIdOf($entry);

        if ($voyageId === null || $entry->op === PowerSyncCrudEntryData::OP_DELETE || ! $this->hasLeft($position, $voyageId)) {
            return $entry;
        }

        $data = $entry->data ?? [];

        if ($entry->type === PowerSyncCrudType::VoyageBoat && $this->isGone(Boat::class, $data['boat_id'] ?? null)) {
            $this->uploadWarnings->add(__('A boat chosen for this voyage no longer exists. The voyage is saved without it.'));

            return null;
        }

        if ($entry->type === PowerSyncCrudType::VoyageGuide && $this->isGone(Guide::class, $data['guide_id'] ?? null)) {
            $this->uploadWarnings->add(__('A guide chosen for this voyage no longer exists. The voyage is saved without them.'));

            return null;
        }

        if ($entry->type !== PowerSyncCrudType::Voyages) {
            return $entry;
        }

        $kept = $this->onWhatIsLeft($data, Voyage::query()->whereKey(VoyageAlias::voyageId($voyageId))->first());
        $this->warnAboutWhatIsGone($data, $kept);

        return new PowerSyncCrudEntryData($entry->op, $entry->type, $entry->id, $kept);
    }

    /**
     * Whether to leave the entry out. Staff read nothing about it, except when guests keep a departure that they
     * deleted. Otherwise, the departure that it needs is there if it can be. Someone who does not manage the program gets
     * the same answer as for a departure that never existed.
     *
     * @throws ValidationException
     */
    private function isIgnored(int $position, PowerSyncCrudEntryData $entry): bool
    {
        $voyageId = $this->voyageIdOf($entry);

        if ($voyageId === null) {
            return false;
        }

        if ($this->isCreationOf($voyageId, $this->crud[$position])) {
            VoyageAlias::forgetDeleted($voyageId);

            return false;
        }

        $departureId = VoyageAlias::voyageId($voyageId);

        // Whoever boards while another device deletes the departure waits, then brings it back, and the other way round. The
        // action took this lock already, but loses it when it is refused and only its boardings are applied.
        BookingLock::trips(Voyage::withTrashed()->whereKey($departureId)->value('trip_id'));

        if ($entry->op === PowerSyncCrudEntryData::OP_DELETE) {
            return $this->isKept($position, $entry, $departureId);
        }

        if (Voyage::query()->whereKey($departureId)->exists()) {
            return false;
        }

        $deleted = Voyage::onlyTrashed()->whereKey($departureId)->first();

        if ($deleted?->program?->userCanManage($this->userId) !== true) {
            return false;
        }

        $departure = $deleted->trip?->currentVoyage();

        if ($departure === null) {
            if (! $this->isNeeded($position, $entry, $voyageId)) {
                // The device takes it back itself.
                return $this->isDeletedLater($position, $entry->type, $entry->id);
            }

            $departure = $this->bringBack($deleted, $position, $voyageId);
        }

        if ($departure->getKey() !== $voyageId) {
            VoyageAlias::remember($voyageId, $departure);
        }

        return false;
    }

    /**
     * Keeps the departure whose creation is refused, alone or with the rest of its action, as a deleted one: a guest who
     * boarded on it or its start, in this action or a later one, then brings it back.
     */
    public function rememberRefusedCreation(int $position): void
    {
        $entry = $this->crud[$position];
        $id = $entry['id'] ?? null;
        $data = $entry['data'] ?? null;

        if (! is_string($id) || ! is_array($data) || ! $this->isCreationOf($id, $entry)) {
            return;
        }

        $data = $this->onWhatIsLeft($data);
        $tripId = $data['trip_id'] ?? null;
        $route = Str::isUlid($data['water_route_id'] ?? null) ? WaterRoute::query()->whereKey($data['water_route_id'])->first() : null;
        $trip = Str::isUlid($tripId) ? Trip::query()->whereKey($tripId)->first() : null;

        if (
            $route?->program?->userCanManage($this->userId) !== true
            || $trip?->getKey() !== $tripId
            || ($trip !== null && $trip->program_id !== $route->program_id)
            // The id belongs to the departure of another trip.
            || ($id !== $tripId && Trip::query()->whereKey($id)->exists())
        ) {
            return;
        }

        BookingLock::trips($tripId);
        $known = Voyage::withTrashed()->whereKey($id)->first();

        // A deleted one takes the trip and the route of this creation, the last that staff wanted.
        if ($known === null || ($known->trashed() && $known->program_id === $route->program_id)) {
            VoyageLifecycle::create([
                'id' => $id,
                'program_id' => $route->program_id,
                'user_id' => $this->userId,
                'trip_id' => $tripId,
                'water_route_id' => $route->getKey(),
                'status' => VoyageStatus::Ready,
            ])->delete();
        }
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

        $isOfAnother = $departureId !== $entry->id || $this->hasJoinedAnother($voyage, $position, $entry->id);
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
    private function hasJoinedAnother(Voyage $voyage, int $position, string $voyageId): bool
    {
        $creationId = $this->lastCreationId($position, $voyageId);

        return $creationId !== null && $creationId !== $voyage->creation_id;
    }

    /**
     * Whether the rest of the batch, up to the deletion of the departure by the device itself, holds a guest or a start.
     * Another change of the departure brings nothing back by itself.
     */
    private function isNeeded(int $position, PowerSyncCrudEntryData $entry, string $voyageId): bool
    {
        if ($this->hasLeft($position, $voyageId)) {
            return true;
        }

        if ($entry->type === PowerSyncCrudType::Voyages && $this->lastCreation($position, $voyageId) === null) {
            return false;
        }

        return array_any(
            $this->idsSent($this->restUntilDeletion($position, $voyageId), PowerSyncCrudType::Passengers, $voyageId),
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
     * Whether the rest of the batch says that the boat left, and does not take it back.
     */
    private function hasLeft(int $position, string $voyageId): bool
    {
        $status = null;

        foreach ($this->restUntilDeletion($position, $voyageId) as $entry) {
            if ($this->isAbout($voyageId, $entry, PowerSyncCrudEntryData::OP_PATCH)) {
                $status = $entry['data']['status'] ?? $status;
            }
        }

        return in_array($status, [VoyageStatus::Underway->value, VoyageStatus::Completed->value], true);
    }

    /**
     * Ready for its guests, with nothing else. The boat really left when the batch holds its start: the boats and guides that
     * were deleted with the departure come back too. Only those of the batch, when it creates the departure: the others are
     * those of another device. Those that the batch still adds after this entry are not concerned. Must run under the lock of
     * the trip.
     */
    private function bringBack(Voyage $deleted, int $position, string $voyageId): Voyage
    {
        $creation = $this->lastCreation($position, $voyageId);
        $sent = array_slice($this->crud, 0, $position);
        $crewIds = match (true) {
            ! $this->hasLeft($position, $voyageId) => [],
            $creation === null => array_merge(...array_map(
                static fn (string $table): array => DB::table($table)->where('voyage_id', $deleted->getKey())->pluck('id')->all(),
                ['voyage_boat', 'voyage_guide'],
            )),
            default => [
                ...$this->idsSent($sent, PowerSyncCrudType::VoyageBoat, $voyageId),
                ...$this->idsSent($sent, PowerSyncCrudType::VoyageGuide, $voyageId),
            ],
        };

        if ($creation !== null) {
            $this->warnAboutWhatIsGone($creation['data'], $deleted->only(['trip_id', 'water_route_id']));
        } elseif ($this->hasLeft($position, $voyageId)) {
            $this->uploadWarnings->add(
                __('This voyage had been deleted on another device. It is back, because its boat left: check its route, its boats and its guides.'),
            );
        }

        $voyage = VoyageLifecycle::create([
            ...$deleted->only(['id', 'program_id', 'trip_id', 'water_route_id']),
            'user_id' => $this->userId,
            'status' => VoyageStatus::Ready,
            // The device may still delete the departure that its creation brought back.
            'creation_id' => $this->lastCreationId($position, $voyageId),
        ], $crewIds);

        Log::info('PowerSync upload brought a deleted departure back.', [
            'user_id' => $this->userId,
            'voyage_id' => $voyageId,
        ]);

        return $voyage;
    }

    /**
     * What a device says of its departure, without its trip when it was deleted, and on another route when its own was.
     *
     * @param  array<string, mixed>  $data
     * @param  Voyage|null  $voyage  The departure, when the server has it.
     * @return array<string, mixed>
     */
    private function onWhatIsLeft(array $data, ?Voyage $voyage = null): array
    {
        if ($this->isGone(Trip::class, $data['trip_id'] ?? null)) {
            $data['trip_id'] = null;
        }

        if ($this->isGone(WaterRoute::class, $data['water_route_id'] ?? null)) {
            $trip = array_key_exists('trip_id', $data) ? Trip::query()->whereKey($data['trip_id'])->first() : $voyage?->trip;
            $programId = $trip->program_id ?? $voyage->program_id ?? $data['program_id'] ?? null;

            if (Str::isUlid($programId)) {
                $data['water_route_id'] = ReplacementRoute::find($data['water_route_id'], $trip, $programId)?->getKey() ?? $data['water_route_id'];
            }
        }

        return $data;
    }

    /**
     * @param  array<string, mixed>  $sent
     * @param  array<string, mixed>  $kept
     */
    private function warnAboutWhatIsGone(array $sent, array $kept): void
    {
        if (($kept['trip_id'] ?? null) === null && $this->isGone(Trip::class, $sent['trip_id'] ?? null)) {
            $this->uploadWarnings->add(__('The trip of this voyage was deleted. The voyage is saved without it.'));
        }

        if (($kept['water_route_id'] ?? null) !== ($sent['water_route_id'] ?? null) && $this->isGone(WaterRoute::class, $sent['water_route_id'] ?? null)) {
            $this->uploadWarnings->add(__('The route of this voyage was deleted. The voyage is saved with the route “:route”: correct it if needed.', [
                'route' => (string) WaterRoute::query()->whereKey($kept['water_route_id'])->value('name'),
            ]));
        }
    }

    /**
     * @param  class-string<Model>  $model
     *
     * @phpstan-assert-if-true string $id
     */
    private function isGone(string $model, mixed $id): bool
    {
        return Str::isUlid($id) && $model::query()->whereKey($id)->doesntExist();
    }

    /**
     * The departure that the entry changes, or needs.
     */
    private function voyageIdOf(PowerSyncCrudEntryData $entry): ?string
    {
        $id = match (true) {
            $entry->type === PowerSyncCrudType::Voyages => $entry->id,
            $entry->op === PowerSyncCrudEntryData::OP_PUT => $entry->data['voyage_id'] ?? null,
            default => null,
        };

        return is_string($id) ? $id : null;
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
     * Null when the device created no departure, or is not updated yet and gives no id to its creations.
     */
    private function lastCreationId(int $before, string $voyageId): ?string
    {
        $id = $this->lastCreation($before, $voyageId)['data']['creation_id'] ?? null;

        return Str::isUlid($id) ? $id : null;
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
