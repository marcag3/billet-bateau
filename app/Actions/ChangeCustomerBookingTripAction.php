<?php

namespace App\Actions;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Support\Bookings\BookingLifecycle;
use App\Support\Bookings\BookingSnapshot;
use App\Support\Bookings\TripTicketConstraints;
use App\Support\Trips\PublicTripOptions;
use Illuminate\Validation\ValidationException;

/**
 * Moves a booking to another trip of its program at the request of its guest. The seats of the first
 * trip are given up only if the other trip has enough: otherwise nothing changes.
 *
 * Ticket types and their prices belong to the program, so the tickets are valid on any of its trips,
 * unless the constraints of the other trip refuse them.
 * The limit of active bookings is not checked: the guest does not get one more.
 */
final class ChangeCustomerBookingTripAction
{
    public function __construct(
        private readonly CancelPublicBookingAction $cancelAction,
        private readonly BookingLifecycle $lifecycle,
    ) {}

    /**
     * @throws ValidationException
     */
    public function handle(Booking $booking, string $tripId): void
    {
        // The request was sent twice.
        if ($booking->trip_id === $tripId) {
            return;
        }

        $before = null;
        $this->lifecycle->moveByGuest($booking, $tripId, function (Booking $locked) use ($tripId, &$before): void {
            $this->cancelAction->assertGuestCanChange($locked->load(CancelPublicBookingAction::PREVIEW_RELATIONS));
            $this->assertOffered($locked, $tripId);
            $before = BookingSnapshot::of((string) $locked->getKey());
        });

        SendBookingModifiedNotificationAction::run((string) $booking->getKey(), $before);
    }

    /**
     * @throws ValidationException
     */
    private function assertOffered(Booking $booking, string $tripId): void
    {
        $program = Program::query()->findOrFail($booking->program_id);
        $trip = Trip::query()->whereKey($tripId)->whereBelongsTo($program)->first();

        if ($trip === null || ! PublicTripOptions::isOpen($program) || ! $trip->isPubliclyBookable()) {
            throw ValidationException::withMessages([
                'trip_id' => [__('This trip is no longer available for booking.')],
            ]);
        }

        TripTicketConstraints::forTrip($trip)?->assertAccepts(
            $booking->bookingTickets->countBy('ticket_type_id')->all(),
            $booking->bookingTickets->map(static fn (BookingTicket $ticket): TicketType => $ticket->ticketType)->keyBy('id'),
            'trip_id',
        );
    }
}
