<?php

namespace App\Enums;

enum VoyageStatus: string
{
    case Draft = 'draft';
    case Ready = 'ready';
    case Underway = 'underway';
    case Completed = 'completed';
    case Cancelled = 'cancelled';

    /**
     * Which departure stands for a trip that has several, lowest first. The client uses the same order
     * (`currentTripVoyage()`).
     */
    public function precedence(): int
    {
        return match ($this) {
            self::Underway => 0,
            self::Completed => 1,
            self::Cancelled => 2,
            self::Ready => 3,
            self::Draft => 4,
        };
    }
}
