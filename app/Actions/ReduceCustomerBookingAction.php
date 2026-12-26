<?php

namespace App\Actions;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\TicketType;
use App\Support\Bookings\BookingSnapshot;
use App\Support\Bookings\GuestBookingLock;
use App\Support\Bookings\TicketTypeDependencies;
use App\Support\Bookings\TripTicketConstraints;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Removes seats from a booking at the request of its guest. They can never add any.
 */
final class ReduceCustomerBookingAction
{
    public function __construct(private readonly CancelPublicBookingAction $cancelAction) {}

    /**
     * @param  array<string, int>  $quantitiesToKeep  By ticket type id; a type left out keeps all its tickets.
     *
     * @throws ValidationException
     */
    public function handle(Booking $booking, array $quantitiesToKeep): void
    {
        $before = null;
        $removedCount = DB::transaction(function () use ($booking, $quantitiesToKeep, &$before): int {
            $locked = GuestBookingLock::acquire($booking, 'booking')->load(CancelPublicBookingAction::PREVIEW_RELATIONS);
            $this->cancelAction->assertGuestCanChange($locked);

            $before = BookingSnapshot::of((string) $locked->getKey());

            $ticketsByTypeId = $locked->bookingTickets
                ->groupBy(static fn (BookingTicket $ticket): string => (string) $ticket->ticket_type_id);
            $ticketTypes = new Collection($ticketsByTypeId
                ->map(static fn (Collection $tickets): TicketType => $tickets->firstOrFail()->ticketType)
                ->all());

            $quantities = $this->resolveQuantities($quantitiesToKeep, $ticketsByTypeId->map->count()->all(), $ticketTypes);

            // Only the minimum: fewer seats cannot break the other constraints of the trip.
            TripTicketConstraints::forTrip($locked->trip)?->assertCanKeep(array_sum($quantities), $locked->bookingTickets->count());

            $ticketIds = $ticketsByTypeId->flatMap(
                fn (Collection $tickets, string $typeId): array => $this->ticketsToRemove($tickets, $quantities[$typeId]),
            );

            return $ticketIds->isEmpty() ? 0 : BookingTicket::query()->whereKey($ticketIds->all())->delete();
        });

        if ($removedCount > 0) {
            SendBookingModifiedNotificationAction::run((string) $booking->getKey(), $before);
        }
    }

    /**
     * @param  array<string, int>  $quantitiesToKeep
     * @param  array<string, int>  $currentQuantities
     * @param  Collection<string, TicketType>  $ticketTypes
     * @return array<string, int> Tickets to keep for each type of the booking.
     *
     * @throws ValidationException
     */
    private function resolveQuantities(array $quantitiesToKeep, array $currentQuantities, Collection $ticketTypes): array
    {
        $quantities = [...$currentQuantities, ...$quantitiesToKeep];

        foreach ($quantities as $typeId => $quantity) {
            $currentQuantity = $currentQuantities[$typeId] ?? 0;

            if ($quantity > $currentQuantity) {
                throw ValidationException::withMessages([
                    'ticket_quantities' => [__('You can only remove seats from this booking.')],
                ]);
            }

            $ticketType = $ticketTypes->get($typeId);

            if ($ticketType !== null
                && $quantity > 0
                && $quantity < $currentQuantity
                && $quantity < $ticketType->min_per_purchase) {
                throw ValidationException::withMessages([
                    "ticket_quantities.{$typeId}" => [__('You must select at least :min tickets for :title.', [
                        'min' => $ticketType->min_per_purchase,
                        'title' => $ticketType->title,
                    ])],
                ]);
            }
        }

        if (array_sum($quantities) === 0) {
            throw ValidationException::withMessages([
                'ticket_quantities' => [__('Keep at least one seat, or cancel the booking.')],
            ]);
        }

        TicketTypeDependencies::assertSatisfied($quantities, $ticketTypes);

        return $quantities;
    }

    /**
     * The latest tickets go first, those with a signed waiver last.
     *
     * @param  Collection<int, BookingTicket>  $tickets
     * @return list<string>
     */
    private function ticketsToRemove(Collection $tickets, int $quantityToKeep): array
    {
        return $tickets
            ->sortBy([
                static fn (BookingTicket $a, BookingTicket $b): int => ($a->waiver_confirmation_id === null) <=> ($b->waiver_confirmation_id === null),
                static fn (BookingTicket $a, BookingTicket $b): int => $a->getKey() <=> $b->getKey(),
            ])
            ->slice($quantityToKeep)
            ->map(static fn (BookingTicket $ticket): string => (string) $ticket->getKey())
            ->values()
            ->all();
    }
}
