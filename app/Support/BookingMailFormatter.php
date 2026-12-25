<?php

namespace App\Support;

use App\Models\Booking;
use Illuminate\Support\Collection;
use Illuminate\Support\HtmlString;

final class BookingMailFormatter
{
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
     * A mail line that shows free text as written: no character of it is read as HTML or Markdown.
     *
     * @param  string  $key  A translation with a `:text` placeholder.
     */
    public static function literalLine(string $key, string $text): HtmlString
    {
        $encoded = preg_replace_callback(
            '/[^\p{L}\p{N} ]/u',
            static fn (array $match): string => '&#'.mb_ord($match[0]).';',
            $text,
        );

        return new HtmlString(__($key, ['text' => (string) $encoded]));
    }

    public static function formatSalutation(?string $emailSignature): string
    {
        $closing = __('Cordialement,');
        $signature = trim((string) ($emailSignature ?? ''));

        if ($signature === '') {
            return $closing;
        }

        return $closing."\n\n".$signature;
    }
}
