<?php

namespace App\Support\Trips;

use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Trip;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Validation\ValidationException;

/**
 * Seats taken on a trip, counted like the control panel does on the client.
 *
 * A ticket of an active booking holds a seat until staff release it (`released_at`) or until the guest
 * lets the confirmation delay of the booking pass. Someone on the manifest always holds a seat, whether
 * their ticket still holds one, never made it to the server, or belongs to a cancelled booking.
 */
final class TripSeatOccupancy
{
    public static function forTrip(string $tripId): int
    {
        return self::forTrips([$tripId])[$tripId] ?? 0;
    }

    /**
     * @param  list<string>  $tripIds
     * @return array<string, int> Seats taken by trip id; trips without any are left out.
     */
    public static function forTrips(array $tripIds): array
    {
        if ($tripIds === []) {
            return [];
        }

        $seatsByTripId = BookingTicket::query()
            ->join('bookings', 'bookings.id', '=', 'booking_tickets.booking_id')
            ->leftJoin('passengers', 'passengers.booking_ticket_id', '=', 'booking_tickets.id')
            ->whereIn('bookings.trip_id', $tripIds)
            ->where(static function (Builder $query): void {
                $query->whereNotNull('passengers.id')->orWhere(self::reserved(...));
            })
            ->selectRaw('bookings.trip_id as trip_id, count(*) as seats')
            ->groupBy('bookings.trip_id')
            ->pluck('seats', 'trip_id')
            ->map(static fn (mixed $seats): int => (int) $seats)
            ->all();

        foreach (self::extraSeatsForPassengersWithoutTicket($tripIds) as $tripId => $seats) {
            $seatsByTripId[$tripId] = ($seatsByTripId[$tripId] ?? 0) + $seats;
        }

        return $seatsByTripId;
    }

    /**
     * Runs a write that may take seats on a trip, and rejects it if it takes more than are left.
     * Must run inside a transaction: the trip stays locked and a rejected write is rolled back.
     *
     * @throws ValidationException
     */
    public static function guard(string $tripId, string $errorKey, Closure $write): void
    {
        $trip = Trip::query()->whereKey($tripId)->with('product')->lockForUpdate()->first();

        if ($trip === null) {
            throw ValidationException::withMessages([
                $errorKey => __('The selected trip is not available for this program.'),
            ]);
        }

        if ($trip->product === null) {
            throw ValidationException::withMessages([
                $errorKey => __('The selected trip is not available for booking.'),
            ]);
        }

        $seatsBefore = self::forTrip($tripId);
        $write();
        $seatsAfter = self::forTrip($tripId);

        if ($seatsAfter > $seatsBefore && $seatsAfter > (int) $trip->product->capacity) {
            throw ValidationException::withMessages([
                $errorKey => __('This trip does not have enough remaining capacity.'),
            ]);
        }
    }

    public static function isOverCapacity(string $tripId): bool
    {
        $capacity = Trip::query()->whereKey($tripId)->with('product')->first()?->product?->capacity;

        return $capacity !== null && self::forTrip($tripId) > (int) $capacity;
    }

    /**
     * Tickets that hold a seat even if nobody boarded with them.
     *
     * @param  Builder<BookingTicket>  $query
     */
    private static function reserved(Builder $query): void
    {
        $query
            ->whereNull('bookings.deleted_at')
            ->whereNull('booking_tickets.released_at')
            ->where(static function (Builder $query): void {
                $query
                    ->whereNull('bookings.confirmation_expires_at')
                    ->orWhere('bookings.confirmation_expires_at', '>', now());
            });
    }

    /**
     * Passengers without a `booking_ticket_id` first account for tickets of their booking nobody
     * boarded with, those that hold no seat first; the others take a seat of their own.
     *
     * @param  list<string>  $tripIds
     * @return array<string, int>
     */
    private static function extraSeatsForPassengersWithoutTicket(array $tripIds): array
    {
        $groups = Passenger::query()
            ->join('voyages', 'voyages.id', '=', 'passengers.voyage_id')
            ->leftJoin('bookings', 'bookings.id', '=', 'passengers.booking_id')
            ->whereIn('voyages.trip_id', $tripIds)
            ->whereNull('passengers.booking_ticket_id')
            ->selectRaw('voyages.trip_id as trip_id, passengers.booking_id as booking_id, count(*) as passengers_count')
            ->groupBy('voyages.trip_id', 'passengers.booking_id')
            ->toBase()
            ->get();

        if ($groups->isEmpty()) {
            return [];
        }

        $unboardedTickets = BookingTicket::query()
            ->whereIn('booking_tickets.booking_id', $groups->pluck('booking_id')->filter()->all())
            ->whereDoesntHave('passenger')
            ->join('bookings', 'bookings.id', '=', 'booking_tickets.booking_id')
            ->selectRaw('booking_tickets.booking_id, count(*) as unboarded')
            ->groupBy('booking_tickets.booking_id');

        $unboarded = (clone $unboardedTickets)->pluck('unboarded', 'booking_id');
        $reserved = $unboardedTickets->where(self::reserved(...))->pluck('unboarded', 'booking_id');

        $extraByTripId = [];

        foreach ($groups as $group) {
            $bookingId = (string) $group->booking_id;
            $reservedTickets = (int) ($reserved[$bookingId] ?? 0);
            $freedTickets = (int) ($unboarded[$bookingId] ?? 0) - $reservedTickets;
            $afterFreed = max(0, (int) $group->passengers_count - $freedTickets);
            $alreadyCounted = min($afterFreed, $reservedTickets);

            $extraByTripId[$group->trip_id] = ($extraByTripId[$group->trip_id] ?? 0)
                + (int) $group->passengers_count - $alreadyCounted;
        }

        return $extraByTripId;
    }
}
