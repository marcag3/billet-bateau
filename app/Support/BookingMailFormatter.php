<?php

namespace App\Support;

use App\Data\Programs\BookingTotalData;
use App\Models\Booking;
use App\Models\Program;
use Illuminate\Support\Collection;
use Illuminate\Support\HtmlString;
use Illuminate\Support\Number;
use Illuminate\Support\Str;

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
        'bookingTickets.ticketType:id,title',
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
     * The total to show under the tickets of an active booking, and how to pay it. Nothing when it is not known.
     *
     * @return list<string>
     */
    public static function totalLines(Booking $booking): array
    {
        $total = BookingTotalData::forBooking($booking);

        if ($total === null) {
            return [];
        }

        $isStillToPay = $total->isPaymentDue() && $booking->trip?->scheduled_departure_at->isPast() !== true;

        return [
            __('Total : :total', ['total' => self::formatTotal($total)]),
            ...($isStillToPay ? [__('Rien à payer maintenant : le paiement se fait sur place.')] : []),
        ];
    }

    /**
     * Worded as on the screens: see `formatBookingTotal()` in `resources/js/utilities/ticket-type-display.ts`.
     */
    private static function formatTotal(BookingTotalData $total): string
    {
        if (! $total->isPaymentDue()) {
            return __('Gratuit');
        }

        $parts = array_values(array_filter([
            $total->price_cents > 0
                ? (string) Number::currency($total->price_cents / 100, 'CAD', app()->getLocale() === 'fr' ? 'fr_CA' : 'en_CA')
                : null,
            $total->has_pay_what_you_can ? __('Prix libre') : null,
            $total->has_unlisted_price ? __('Prix non indiqué') : null,
        ]));

        return implode(' + ', [$parts[0], ...array_map(Str::lcfirst(...), array_slice($parts, 1))]);
    }

    /**
     * « Bonjour Alex, », for every email to a guest.
     */
    public static function greeting(?string $guestName): HtmlString
    {
        $name = GuestName::forDisplay($guestName);

        return $name === null ? new HtmlString(__('Bonjour,')) : self::literalLine('Bonjour :name,', ['name' => $name]);
    }

    /**
     * A mail line that shows free text as written: no character of it is read as HTML or Markdown.
     *
     * @param  array<string, string>  $texts  By placeholder of the translation.
     */
    public static function literalLine(string $key, array $texts): HtmlString
    {
        return new HtmlString(__($key, array_map(self::encode(...), $texts)));
    }

    /**
     * Free text that is a line of its own, as written.
     */
    public static function literalText(string $text): HtmlString
    {
        return new HtmlString(self::encode((string) preg_replace('/\s*\R\s*/u', ' ', $text)));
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
