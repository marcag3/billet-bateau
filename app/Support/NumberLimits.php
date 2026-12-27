<?php

namespace App\Support;

/**
 * The largest numbers that an upload may hold.
 */
final class NumberLimits
{
    /** Seats, minutes or tickets that staff type. Also the limit of the forms, `WHOLE_NUMBER_MAX` in `zod-fields.ts`. */
    public const int WHOLE_NUMBER = 9_999;

    /** 99 999,99 $. Also the limit of the form, `PRICE_CENTS_MAX` in `ticket-types.validation.ts`. */
    public const int PRICE_CENTS = 9_999_999;

    /**
     * What an INTEGER column of PostgreSQL holds, for the numbers that the app copies from another row: that row may
     * be older than the limits above.
     */
    public const int INTEGER_COLUMN = 2_147_483_647;
}
