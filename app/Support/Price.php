<?php

namespace App\Support;

use Illuminate\Support\Number;

final class Price
{
    /** « 25,00 $ » or "$25.00", in the current language. Same as `formatPriceCents()` in `ticket-type-display.ts`. */
    public static function format(int $cents): string
    {
        return (string) Number::currency($cents / 100, 'CAD', app()->getLocale() === 'fr' ? 'fr_CA' : 'en_CA');
    }
}
