<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Passenger;
use App\Models\Trip;
use App\Models\Voyage;
use App\Support\Bookings\GuestBookingRights;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class GuestBookingRightsTest extends TestCase
{
    use RefreshDatabase;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $trip = Trip::factory()->create(['scheduled_departure_at' => now()->addDay()]);
        $this->booking = Booking::factory()->forTrip($trip)->create();
        BookingTicket::factory()->count(2)->create(['booking_id' => $this->booking->getKey()]);
    }

    public function test_a_guest_can_change_a_booking_whose_trip_is_being_prepared(): void
    {
        self::voyage($this->booking, VoyageStatus::Draft);

        $this->assertNull(GuestBookingRights::blockReason($this->booking->fresh()));
        GuestBookingRights::assertCanChange($this->booking->fresh());
    }

    /**
     * @param  Closure(Booking): mixed  $block
     */
    #[DataProvider('blocks')]
    public function test_says_why_a_guest_can_no_longer_change_their_booking(Closure $block, string $reason): void
    {
        $block($this->booking);

        $this->assertSame($reason, GuestBookingRights::blockReason($this->booking->fresh()));
    }

    /**
     * @param  Closure(Booking): mixed  $block
     */
    #[DataProvider('blocks')]
    public function test_a_change_is_refused_for_what_happened_since_the_booking_was_read(Closure $block, string $reason): void
    {
        $seen = $this->booking->fresh();
        $this->assertNull(GuestBookingRights::blockReason($seen));
        $block($this->booking);

        $this->assertSame($reason, GuestBookingRights::currentBlockReason($seen));

        $this->expectExceptionObject(ValidationException::withMessages([
            'booking' => 'This booking can no longer be changed.',
        ]));
        GuestBookingRights::assertCanChange($seen);
    }

    /**
     * @return array<string, array{Closure(Booking): mixed, string}>
     */
    public static function blocks(): array
    {
        return [
            'departure time passed' => [static fn (Booking $booking) => $booking->trip->update(['scheduled_departure_at' => now()->subMinute()]), 'past_departure'],
            'checked in' => [static fn (Booking $booking) => CheckIn::factory()->forBookingAndVoyage($booking, self::voyage($booking, VoyageStatus::Draft))->create(), 'checked_in'],
            'someone on the manifest' => [static fn (Booking $booking) => Passenger::factory()->forVoyage(self::voyage($booking, VoyageStatus::Draft))->create(['booking_id' => $booking->getKey()]), 'checked_in'],
            'departure ready' => [static fn (Booking $booking) => self::voyage($booking, VoyageStatus::Ready), 'voyage_started'],
            'one seat given away' => [static fn (Booking $booking) => $booking->bookingTickets()->first()->update(['released_at' => now()]), 'seat_released'],
        ];
    }

    public function test_a_booking_without_a_trip_has_nothing_left_to_change(): void
    {
        $this->booking->update(['trip_id' => null]);

        $this->assertSame('past_departure', GuestBookingRights::blockReason($this->booking->fresh()));
    }

    private static function voyage(Booking $booking, VoyageStatus $status): Voyage
    {
        return Voyage::factory()->forTrip($booking->trip)->create(['status' => $status]);
    }
}
