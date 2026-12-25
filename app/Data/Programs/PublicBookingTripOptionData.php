<?php

namespace App\Data\Programs;

use App\Models\Trip;
use App\Support\Bookings\TripTicketConstraints;
use Spatie\LaravelData\Data;

final class PublicBookingTripOptionData extends Data
{
    public function __construct(
        public string $id,
        public string $scheduled_departure_at,
        public int $capacity,
        public int $remaining_capacity,
        public string $product_id,
        public string $product_name,
        public ?string $product_description,
        public ?string $boat_type_banner_url,
        public ?string $water_route_name,
        public ?int $water_route_duration_minutes,
        public ?string $product_banner_url,
        public ?TripTicketConstraints $ticket_constraints,
    ) {}

    public static function fromTrip(Trip $trip, int $usedSeatCount): self
    {
        $product = $trip->product;
        if ($product === null) {
            throw new \InvalidArgumentException('Trip must have product (and relations) loaded for public booking options.');
        }

        $capacity = (int) $product->capacity;
        $remaining = max(0, $capacity - $usedSeatCount);

        $boatType = $product->relationLoaded('boatType') ? $product->boatType : null;
        $boatTypeBannerUrl = $boatType !== null ? $boatType->getImageUrl('banner') : null;
        $waterRoute = $product->relationLoaded('waterRoute') ? $product->waterRoute : null;
        $waterRouteName = $waterRoute !== null ? (string) $waterRoute->name : null;
        $waterRouteDurationMinutes = $waterRoute !== null ? (int) $waterRoute->duration_minutes : null;

        $bannerUrl = $product->getImageUrl('banner');

        return new self(
            id: (string) $trip->getKey(),
            scheduled_departure_at: $trip->scheduled_departure_at->toIso8601String(),
            capacity: $capacity,
            remaining_capacity: $remaining,
            product_id: (string) $product->getKey(),
            product_name: (string) $product->name,
            product_description: $product->description,
            boat_type_banner_url: $boatTypeBannerUrl,
            water_route_name: $waterRouteName,
            water_route_duration_minutes: $waterRouteDurationMinutes,
            product_banner_url: $bannerUrl,
            ticket_constraints: TripTicketConstraints::forTrip($trip),
        );
    }
}
