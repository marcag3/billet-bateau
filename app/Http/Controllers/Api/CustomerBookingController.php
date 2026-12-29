<?php

namespace App\Http\Controllers\Api;

use App\Actions\CancelPublicBookingAction;
use App\Actions\ChangeCustomerBookingTripAction;
use App\Actions\ConfirmCustomerBookingAction;
use App\Actions\ReduceCustomerBookingAction;
use App\Data\Programs\CustomerBookingData;
use App\Data\Programs\PublicBookingTripOptionData;
use App\Http\Controllers\Controller;
use App\Models\Booking;
use App\Models\Customer;
use App\Support\Bookings\GuestBookingRights;
use App\Support\Trips\PublicTripOptions;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/**
 * The bookings of the signed-in customer. A booking of someone else answers 404, like one that does not
 * exist, and staff sessions count for nothing here. One on hold can only be confirmed or cancelled.
 */
class CustomerBookingController extends Controller
{
    public function index(): JsonResponse
    {
        $customer = $this->customer();
        $bookings = $customer->confirmedBookings()->withTrashed()->get()
            ->concat($customer->bookingsOnHold()->get())
            ->load('trip')
            ->sortBy(static fn (Booking $booking) => $booking->trip?->scheduled_departure_at);

        return response()->json(['data' => CustomerBookingData::forBookings($bookings)]);
    }

    /**
     * The other trips the booking can move to: those that accept all of its tickets.
     */
    public function trips(string $bookingId): JsonResponse
    {
        $booking = $this->booking($bookingId);
        GuestBookingRights::assertCanChange($booking);
        $booking->loadMissing('bookingTickets');

        $program = $booking->program()->firstOrFail();
        $seats = $booking->bookingTickets->count();
        $quantities = $booking->bookingTickets->countBy('ticket_type_id')->all();

        $trips = PublicTripOptions::isOpen($program) ? PublicTripOptions::forProgram($program) : [];

        return response()->json([
            'data' => array_values(array_filter(
                $trips,
                static fn (PublicBookingTripOptionData $trip): bool => $trip->id !== $booking->trip_id
                    && $trip->remaining_capacity >= $seats
                    && ($trip->ticket_constraints === null || $trip->ticket_constraints->accepts($quantities)),
            )),
        ]);
    }

    public function changeTrip(Request $request, string $bookingId, ChangeCustomerBookingTripAction $action): JsonResponse
    {
        $booking = $this->booking($bookingId);
        $validated = $request->validate(['trip_id' => ['required', 'string', 'ulid']]);

        $action->handle($booking, $validated['trip_id']);

        return response()->json([], 204);
    }

    public function reduce(Request $request, string $bookingId, ReduceCustomerBookingAction $action): JsonResponse
    {
        $booking = $this->booking($bookingId);
        $validated = $request->validate([
            'ticket_quantities' => ['required', 'array'],
            'ticket_quantities.*' => ['required', 'integer', 'min:0'],
        ]);

        $action->handle($booking, array_map(intval(...), $validated['ticket_quantities']));

        return response()->json([], 204);
    }

    public function confirm(string $bookingId, ConfirmCustomerBookingAction $action): JsonResponse
    {
        $customer = $this->customer();
        $booking = $customer->bookings()->withTrashed()->whereKey($bookingId)->first() ?? abort(404);

        $action->handle($booking, $customer);

        return response()->json([], 204);
    }

    public function cancel(string $bookingId, CancelPublicBookingAction $action): JsonResponse
    {
        $customer = $this->customer();
        // The cancelled ones last: the same request may be ending meanwhile.
        $booking = $customer->bookingsOnHold()->whereKey($bookingId)->first()
            ?? $customer->confirmedBookings()->whereKey($bookingId)->first()
            ?? $customer->bookings()->onlyTrashed()->whereKey($bookingId)->first()
            ?? abort(404);

        $action->cancelBooking($booking, 'booking');

        return response()->json([], 204);
    }

    private function booking(string $bookingId): Booking
    {
        return $this->customer()->confirmedBookings()->whereKey($bookingId)->first() ?? abort(404);
    }

    private function customer(): Customer
    {
        return Auth::guard('customer')->user() ?? throw new AuthenticationException(redirectTo: '/customer/login');
    }
}
