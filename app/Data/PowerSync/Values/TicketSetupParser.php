<?php

namespace App\Data\PowerSync\Values;

use App\Support\NumberLimits;
use Illuminate\Validation\ValidationException;

/**
 * Reads the `ticket_setup` column that template day slots and trips share. Devices send it as JSON text.
 */
final class TicketSetupParser
{
    /**
     * @return array<string, mixed>|null
     *
     * @throws ValidationException
     */
    public static function parse(mixed $value): ?array
    {
        if ($value === null) {
            return null;
        }

        $ticketSetup = is_string($value) ? json_decode($value, true) : $value;
        if (! is_array($ticketSetup) || ! in_array($ticketSetup['policy'] ?? null, ['defaults', 'custom'], true)) {
            throw self::refusal([__('The ticket setup cannot be read. Set it again in the trip or the template day.')]);
        }

        $errors = self::errors($ticketSetup);
        if ($errors !== []) {
            throw self::refusal($errors);
        }

        return $ticketSetup;
    }

    /**
     * Ticket types are not looked up: one deleted since must not lose the whole row.
     *
     * @param  array<string, mixed>  $ticketSetup
     * @return list<string>
     */
    private static function errors(array $ticketSetup): array
    {
        $errors = [];

        $allowedTicketTypeIds = $ticketSetup['allowed_ticket_type_ids'] ?? null;
        if ($ticketSetup['policy'] === 'custom' && (! is_array($allowedTicketTypeIds) || $allowedTicketTypeIds === [])) {
            $errors[] = __('Select at least one ticket type in the ticket setup.');
        }

        $min = $ticketSetup['min_per_booking'] ?? 0;
        if (self::isTooLarge($min)) {
            $errors[] = __('The minimum tickets per booking cannot be more than :max.', ['max' => NumberLimits::INTEGER_COLUMN]);
        } elseif (! is_int($min) || $min < 0) {
            $errors[] = __('The minimum tickets per booking must be a whole number, 0 or more.');
        }

        // Null means unlimited.
        $max = $ticketSetup['max_per_booking'] ?? 0;
        if (self::isTooLarge($max)) {
            $errors[] = __('The maximum tickets per booking cannot be more than :max.', ['max' => NumberLimits::INTEGER_COLUMN]);
        } elseif (! is_int($max) || $max < 0) {
            $errors[] = __('The maximum tickets per booking must be a whole number, 0 or more.');
        }

        return $errors;
    }

    /** JSON gives a float for what an integer of PHP cannot hold. */
    private static function isTooLarge(mixed $number): bool
    {
        return (is_int($number) || is_float($number)) && $number > NumberLimits::INTEGER_COLUMN;
    }

    /**
     * @param  list<string>  $messages
     */
    private static function refusal(array $messages): ValidationException
    {
        return ValidationException::withMessages(['data.ticket_setup' => $messages]);
    }
}
