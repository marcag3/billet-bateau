<?php

namespace App\Support\Voyages;

use App\Enums\VoyageStatus;
use App\Models\Trip;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Support\Facades\DB;

/**
 * The creations of departures that the server has accepted. A departure has the id of its trip, so one created again
 * on purpose looks like one sent again: only the id that the device gives to each creation tells them apart. Kept
 * forever: a device may reconnect very late.
 *
 * It belongs to a trip, so that an id used elsewhere hides nothing. A device not updated yet sends none.
 *
 * @phpstan-type Creation object{id: string, trip_id: string, water_route_id: string, created_voyage_id: ?string}
 */
final class VoyageCreation
{
    /**
     * Must run under the lock of the trip.
     *
     * @param  string  $voyageId  The id that the device gave the departure, maybe an alias.
     * @param  ?Voyage  $created  Null when the departure existed already.
     */
    public static function remember(string $id, string $voyageId, string $tripId, string $waterRouteId, ?Voyage $created): void
    {
        DB::table('voyage_creations')->insertOrIgnore([
            'id' => $id,
            'trip_id' => $tripId,
            'voyage_id' => $voyageId,
            'water_route_id' => $waterRouteId,
            'created_voyage_id' => $created?->getKey(),
        ]);
    }

    /**
     * @return Creation|null
     */
    public static function find(string $id, string $tripId): ?object
    {
        /** @var Creation|null */
        return DB::table('voyage_creations')->where('trip_id', $tripId)->where('id', $id)->first();
    }

    /**
     * @return Creation|null
     */
    public static function ofVoyage(string $voyageId): ?object
    {
        /** @var Creation|null */
        return DB::table('voyage_creations')->where('voyage_id', $voyageId)->orderByDesc('created_at')->first();
    }

    /**
     * The departure leaves. Kept once it is undone and deleted: its start sent again is then no news.
     */
    public static function rememberStart(Voyage $voyage): void
    {
        DB::table('voyage_creations')->where('trip_id', $voyage->trip_id)->update(['started_at' => $voyage->started_at]);
    }

    /**
     * The database keeps whole seconds, and a device milliseconds.
     */
    public static function hasStartedAt(string $tripId, string $startedAt): bool
    {
        return DB::table('voyage_creations')
            ->where('trip_id', $tripId)
            ->whereNotNull('started_at')
            ->pluck('started_at')
            ->contains(static fn (string $known): bool => strtotime($known) === strtotime($startedAt));
    }

    /**
     * Creates a deleted departure again, ready for its guests. Null when its route is gone. Must run under the lock
     * of the trip.
     *
     * @param  Creation  $creation
     */
    public static function bringBack(object $creation, string $voyageId, Trip $trip, string $userId): ?Voyage
    {
        if (WaterRoute::query()->whereKey($creation->water_route_id)->doesntExist()) {
            return null;
        }

        return Voyage::query()->create([
            'id' => $voyageId,
            'program_id' => $trip->program_id,
            'user_id' => $userId,
            'trip_id' => $trip->getKey(),
            'water_route_id' => $creation->water_route_id,
            'status' => VoyageStatus::Ready,
        ]);
    }

    /**
     * The device may still delete the departure that its creation brought back.
     */
    public static function linkTo(string $id, Voyage $voyage): void
    {
        DB::table('voyage_creations')
            ->where('trip_id', $voyage->trip_id)
            ->where('id', $id)
            ->update(['created_voyage_id' => $voyage->getKey()]);
    }
}
