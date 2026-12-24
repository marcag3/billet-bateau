<?php

namespace App\Support\Trips;

use App\Data\Programs\PublicBookingTripOptionData;
use App\Models\Booking;
use App\Models\Program;
use App\Models\Trip;
use Illuminate\Support\Facades\Gate;

/**
 * The trips guests can choose online, for a new booking or to move one.
 */
final class PublicTripOptions
{
    /** Whether the program takes bookings online. */
    public static function isOpen(Program $program): bool
    {
        return Gate::allows('createPublic', [Booking::class, $program]);
    }

    /**
     * @return list<PublicBookingTripOptionData>
     */
    public static function forProgram(Program $program): array
    {
        $trips = $program->trips()
            ->publiclyBookable()
            ->orderBy('scheduled_departure_at')
            ->with([
                'product' => static function ($query): void {
                    $query->select([
                        'id',
                        'program_id',
                        'boat_type_id',
                        'water_route_id',
                        'capacity',
                        'name',
                        'description',
                        'banner_object_key',
                    ]);
                },
                'product.boatType:id,name,banner_object_key',
                'product.waterRoute:id,name,duration_minutes,trace',
            ])
            ->get(['id', 'program_id', 'product_id', 'scheduled_departure_at', 'ticket_setup']);

        $usageByTripId = TripSeatOccupancy::forTrips(
            $trips->map(static fn (Trip $trip): string => (string) $trip->getKey())->values()->all(),
        );

        return $trips
            ->map(static fn (Trip $trip): PublicBookingTripOptionData => PublicBookingTripOptionData::fromTrip(
                $trip,
                $usageByTripId[(string) $trip->getKey()] ?? 0,
            ))
            ->values()
            ->all();
    }
}
