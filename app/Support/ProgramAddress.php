<?php

namespace App\Support;

use App\Models\Program;
use Illuminate\Support\HtmlString;

/**
 * Where guests come: the address of the program, as staff typed it.
 */
final class ProgramAddress
{
    /**
     * On one line, null without any part of it.
     */
    public static function format(?Program $program): ?string
    {
        return $program === null ? null : self::join([
            $program->line_1,
            $program->line_2,
            $program->city,
            $program->postal_code,
            $program->country,
        ]);
    }

    /**
     * A search on a map, null without a street: the middle of a city would send guests to the wrong place.
     */
    public static function mapUrl(?Program $program): ?string
    {
        if (trim((string) $program?->line_1) === '') {
            return null;
        }

        // Without the second line: « Porte B » makes the search fail.
        $place = self::join([$program->line_1, $program->city, $program->postal_code, $program->country]);

        return 'https://www.google.com/maps/search/?api=1&query='.rawurlencode((string) $place);
    }

    /**
     * @return list<HtmlString>
     */
    public static function mailLines(?Program $program): array
    {
        $address = self::format($program);
        $mapUrl = self::mapUrl($program);

        return [
            ...($address === null ? [] : [BookingMailFormatter::literalLine('Adresse : :text', ['text' => $address])]),
            ...($mapUrl === null ? [] : [new HtmlString('['.__('Voir sur la carte')."]({$mapUrl})")]),
        ];
    }

    /**
     * @param  list<string|null>  $parts
     */
    private static function join(array $parts): ?string
    {
        $filled = array_filter(
            array_map(static fn (?string $part): string => trim((string) $part), $parts),
            static fn (string $part): bool => $part !== '',
        );

        return $filled === [] ? null : implode(', ', $filled);
    }
}
