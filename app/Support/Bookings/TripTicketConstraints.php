<?php

namespace App\Support\Bookings;

use App\Models\TicketType;
use App\Models\Trip;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Validation\ValidationException;
use Spatie\LaravelData\Data;

/**
 * What a trip created from a template day accepts online. Staff may book outside of it: their app only
 * warns them. Guests see everything that is public here, so the internal note stays out.
 */
final class TripTicketConstraints extends Data
{
    /**
     * @param  list<string>  $allowed_ticket_type_ids  Some may have been deleted since.
     * @param  int  $min_per_booking  All the ticket types together, like the maximum.
     */
    public function __construct(
        public array $allowed_ticket_type_ids,
        public int $min_per_booking,
        public ?int $max_per_booking,
    ) {}

    public static function forTrip(Trip $trip): ?self
    {
        $setup = $trip->ticket_setup;

        if (($setup['policy'] ?? null) !== 'custom') {
            return null;
        }

        return new self(
            allowed_ticket_type_ids: array_values(array_filter($setup['allowed_ticket_type_ids'] ?? [], is_string(...))),
            min_per_booking: $setup['min_per_booking'] ?? 1,
            max_per_booking: $setup['max_per_booking'] ?? null,
        );
    }

    /**
     * @param  array<string, int>  $quantities  By ticket type id.
     * @param  Collection<string, TicketType>  $ticketTypes  Those of the quantities, by id.
     *
     * @throws ValidationException
     */
    public function assertAccepts(array $quantities, Collection $ticketTypes, string $errorKey): void
    {
        $refusal = $this->refusal($quantities, $ticketTypes);

        if ($refusal !== null) {
            throw ValidationException::withMessages([$errorKey => [$refusal]]);
        }
    }

    /**
     * @param  array<string, int>  $quantities  By ticket type id.
     */
    public function accepts(array $quantities): bool
    {
        return $this->refusal($quantities, new Collection) === null;
    }

    /**
     * The fewest tickets that a guest can keep. The minimum no longer counts for a booking that staff made
     * below it: its guest could then only cancel.
     */
    public function minimumToKeep(int $currentTotal): int
    {
        return $currentTotal < $this->min_per_booking ? 1 : max(1, $this->min_per_booking);
    }

    /**
     * @throws ValidationException
     */
    public function assertCanKeep(int $total, int $currentTotal): void
    {
        if ($total < $this->minimumToKeep($currentTotal)) {
            throw ValidationException::withMessages(['ticket_quantities' => [$this->minimumMessage()]]);
        }
    }

    /**
     * @param  array<string, int>  $quantities
     * @param  Collection<string, TicketType>  $ticketTypes
     */
    private function refusal(array $quantities, Collection $ticketTypes): ?string
    {
        foreach (array_keys(array_filter($quantities)) as $ticketTypeId) {
            if (! in_array($ticketTypeId, $this->allowed_ticket_type_ids, true)) {
                return __('This trip does not accept :title tickets.', [
                    'title' => $ticketTypes->get($ticketTypeId)->title ?? '',
                ]);
            }
        }

        $total = array_sum($quantities);

        if ($total < $this->min_per_booking) {
            return $this->minimumMessage();
        }

        if ($this->max_per_booking !== null && $total > $this->max_per_booking) {
            return __('Tickets per booking on this trip: at most :max.', ['max' => $this->max_per_booking]);
        }

        return null;
    }

    private function minimumMessage(): string
    {
        return __('Tickets per booking on this trip: at least :min.', ['min' => $this->min_per_booking]);
    }
}
