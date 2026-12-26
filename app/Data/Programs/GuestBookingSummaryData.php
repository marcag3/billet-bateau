<?php

namespace App\Data\Programs;

use App\Models\Booking;
use App\Support\BookingMailFormatter;
use App\Support\ProgramAddress;
use App\Support\ProgramTimezone;
use Illuminate\Database\Eloquent\Collection;
use Spatie\LaravelData\Data;

/**
 * What a guest reads about their booking, on every page that shows one, cancelled or not.
 */
final class GuestBookingSummaryData extends Data
{
    /**
     * Whole rows: with a few columns only, whoever reads another one from the same booking would not find it.
     *
     * @var list<string>
     */
    private const array RELATIONS = [
        'program',
        'trip.product.boatType',
        'bookingTickets.ticketType',
    ];

    public function __construct(
        public string $id,
        public string $program_name,
        /** Null when guests cannot open the page of the program. */
        public ?string $program_slug,
        public string $contact_name,
        public string $departure_at,
        public string $timezone,
        public string $ticket_summary,
        public ?string $product_name,
        public ?string $product_description,
        public ?string $product_banner_url,
        public ?string $boat_type_banner_url,
        /** Of the program, null when staff gave none. */
        public ?string $address,
        public ?string $map_url,
        public bool $attendance_confirmed,
    ) {}

    /**
     * Loads at once what {@see self::forBooking()} reads, for a list.
     *
     * @param  Collection<int, Booking>  $bookings
     */
    public static function loadFor(Collection $bookings): void
    {
        $bookings->loadMissing(self::RELATIONS);
    }

    /**
     * Loads what it reads and is not loaded yet.
     */
    public static function forBooking(Booking $booking): self
    {
        $booking->loadMissing(self::RELATIONS);
        $program = $booking->program;
        $product = $booking->trip?->product;

        return new self(
            id: (string) $booking->getKey(),
            program_name: $program->name ?? __('Program'),
            program_slug: $program?->isPublished() === true ? $program->slug : null,
            contact_name: (string) ($booking->contact_name ?? ''),
            departure_at: $booking->trip?->scheduled_departure_at->toIso8601String() ?? '',
            timezone: ProgramTimezone::resolve($program),
            ticket_summary: BookingMailFormatter::formatTicketSummary($booking),
            product_name: $product?->name,
            product_description: $product?->description,
            product_banner_url: $product?->getImageUrl('banner'),
            boat_type_banner_url: $product?->boatType?->getImageUrl('banner'),
            address: ProgramAddress::format($program),
            map_url: ProgramAddress::mapUrl($program),
            attendance_confirmed: $booking->attendance_confirmed_at !== null,
        );
    }
}
