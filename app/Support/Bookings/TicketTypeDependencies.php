<?php

namespace App\Support\Bookings;

use App\Models\TicketType;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Validation\ValidationException;

/**
 * Ticket types that are only sold with another one, such as children with an adult.
 */
final class TicketTypeDependencies
{
    /**
     * @param  array<string, int>  $quantities  By ticket type id.
     * @param  Collection<string, TicketType>  $ticketTypes  The types to check, by id.
     *
     * @throws ValidationException
     */
    public static function assertSatisfied(array $quantities, Collection $ticketTypes): void
    {
        foreach ($ticketTypes as $ticketType) {
            $dependsOnTicketTypeId = $ticketType->depends_on_ticket_type_id;
            $maxPerReferenceTicket = $ticketType->max_per_reference_ticket;

            if ($dependsOnTicketTypeId === null || $maxPerReferenceTicket === null) {
                continue;
            }

            $dependentTicketTypeId = (string) $ticketType->getKey();
            $dependentQuantity = (int) ($quantities[$dependentTicketTypeId] ?? 0);

            if ($dependentQuantity <= 0) {
                continue;
            }

            $referenceTicketType = $ticketTypes->get((string) $dependsOnTicketTypeId)
                ?? TicketType::query()->whereKey($dependsOnTicketTypeId)->first();

            if ($referenceTicketType === null) {
                throw ValidationException::withMessages([
                    "ticket_quantities.{$dependentTicketTypeId}" => [__('Invalid ticket dependency configuration.')],
                ]);
            }

            $referenceQuantity = (int) ($quantities[(string) $dependsOnTicketTypeId] ?? 0);

            if ($referenceQuantity <= 0) {
                throw ValidationException::withMessages([
                    "ticket_quantities.{$dependentTicketTypeId}" => [__('Select at least one :reference ticket before adding :dependent tickets.', [
                        'reference' => $referenceTicketType->title,
                        'dependent' => $ticketType->title,
                    ])],
                ]);
            }

            $allowedDependentQuantity = $referenceQuantity * (int) $maxPerReferenceTicket;

            if ($dependentQuantity > $allowedDependentQuantity) {
                throw ValidationException::withMessages([
                    "ticket_quantities.{$dependentTicketTypeId}" => [__('You may select at most :max :dependent ticket(s) per :reference ticket.', [
                        'max' => $maxPerReferenceTicket,
                        'dependent' => $ticketType->title,
                        'reference' => $referenceTicketType->title,
                    ])],
                ]);
            }
        }
    }
}
