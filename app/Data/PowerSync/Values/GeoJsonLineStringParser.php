<?php

namespace App\Data\PowerSync\Values;

use Clickbar\Magellan\Data\Geometries\LineString;
use Clickbar\Magellan\Facades\GeojsonParser;
use InvalidArgumentException;

/**
 * Parses a GeoJSON string into a {@see LineString} of two points or more. Used by validation rules and DTO casts.
 */
final class GeoJsonLineStringParser
{
    /**
     * @throws InvalidArgumentException
     */
    public static function parse(string $value): LineString
    {
        try {
            $geometry = GeojsonParser::parse(trim($value));
        } catch (\Throwable $exception) {
            throw new InvalidArgumentException('The trace is not valid GeoJSON.', previous: $exception);
        }

        if (! $geometry instanceof LineString) {
            throw new InvalidArgumentException('The trace is not a GeoJSON LineString.');
        }

        if (count($geometry->getPoints()) < 2) {
            throw new InvalidArgumentException('The trace has less than two points.');
        }

        return $geometry;
    }
}
