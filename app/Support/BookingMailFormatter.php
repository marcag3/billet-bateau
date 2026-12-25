<?php

namespace App\Support;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use Illuminate\Support\Collection;
use Illuminate\Support\HtmlString;

final class BookingMailFormatter
{
    /**
     * What the emails about an active booking read, with their calendar file and their buttons.
     *
     * @var list<string>
     */
    public const array RELATIONS = [
        'program:id,name,slug,is_active,end_date,email_signature,line_1,line_2,city,postal_code,country,timezone',
        'trip:id,scheduled_departure_at,product_id',
        'trip.product:id,name,description,water_route_id',
        'trip.product.waterRoute:id,duration_minutes',
        'trip.voyages:id,trip_id,status',
        'checkIn:id,booking_id',
        'passengers:id,booking_id',
        'bookingTickets.ticketType:id,title,price_cents,is_pay_what_you_can',
    ];

    public static function formatTicketSummary(Booking $booking): string
    {
        /** @var Collection<int, string> $lines */
        $lines = $booking->bookingTickets
            ->groupBy(static fn ($ticket): string => (string) $ticket->ticket_type_id)
            ->map(function (Collection $group): string {
                $title = $group->first()->ticketType->title ?? __('Billet');

                return __(':count × :title', [
                    'count' => $group->count(),
                    'title' => $title,
                ]);
            })
            ->values();

        if ($lines->isEmpty()) {
            return (string) $booking->bookingTickets->count();
        }

        return $lines->implode(', ');
    }

    /**
     * Whether no ticket has a price to pay, nor one that is still open.
     */
    public static function isFree(Booking $booking): bool
    {
        return $booking->bookingTickets->every(
            static fn (BookingTicket $ticket): bool => $ticket->ticketType?->price_cents === 0
                && ! $ticket->ticketType->is_pay_what_you_can,
        );
    }

    /**
     * A mail line that shows free text as written: no character of it is read as HTML or Markdown.
     *
     * @param  string  $key  A translation with a `:text` placeholder.
     */
    public static function literalLine(string $key, string $text): HtmlString
    {
        return new HtmlString(__($key, ['text' => self::encode($text)]));
    }

    private static function encode(string $text): string
    {
        return (string) preg_replace_callback(
            '/[^\p{L}\p{N} ]/u',
            static fn (array $match): string => '&#'.mb_ord($match[0]).';',
            $text,
        );
    }

    /**
     * Signed as staff wrote it, line by line, or else with the name of the program.
     */
    public static function formatSalutation(?Program $program): HtmlString
    {
        $signature = array_find(
            [$program?->email_signature, $program?->name, config('app.name')],
            static fn (?string $text): bool => trim((string) $text) !== '',
        );
        $lines = array_map(
            static fn (string $line): string => self::encode(trim($line)),
            preg_split('/\R/u', trim((string) $signature)) ?: [],
        );

        return new HtmlString(__('Cordialement,')."\n\n".implode("<br>\n", $lines));
    }
}
