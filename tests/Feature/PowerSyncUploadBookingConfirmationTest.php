<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\BookingModifiedNotification;
use App\Support\Trips\TripSeatOccupancy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Tests\TestCase;

class PowerSyncUploadBookingConfirmationTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    private Program $program;

    private Trip $trip;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->freezeSecond();

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create();
        $this->trip = $this->tripWithCapacity(2);
    }

    public function test_staff_confirm_a_booking_and_a_replay_changes_nothing(): void
    {
        $booking = $this->booking(now()->addMinutes(10));

        $this->uploadPatch($booking, ['confirmation_expires_at' => null], 'applied');
        $this->uploadPatch($booking, ['confirmation_expires_at' => null], 'applied');

        $this->assertTrue($booking->refresh()->isConfirmed());
        $this->assertTrue(now()->equalTo($booking->departure_informed_at));
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
        Notification::assertCount(1);
    }

    public function test_guests_confirmed_at_the_dock_stay_on_the_list_even_over_capacity(): void
    {
        $expired = $this->booking(now()->subMinute(), tickets: 2);
        $this->booking(null, tickets: 2);

        $this->uploadPatch($expired, ['confirmation_expires_at' => null], 'applied');

        $this->assertSame(4, TripSeatOccupancy::forTrip($this->trip->getKey()));
    }

    public function test_an_upload_cannot_put_a_booking_back_on_hold_nor_touch_its_account(): void
    {
        $customer = Customer::factory()->create();
        $booking = $this->booking(null, attributes: ['customer_id' => $customer->getKey()]);

        $this->uploadPatch($booking, [
            'confirmation_expires_at' => now()->addHour()->toIso8601String(),
            'customer_id' => null,
            'cancel_token_hash' => null,
        ], 'applied');

        $booking->refresh();
        $this->assertTrue($booking->isConfirmed());
        $this->assertSame($customer->getKey(), $booking->customer_id);
    }

    public function test_a_later_expiry_does_not_extend_a_hold(): void
    {
        $expiresAt = now()->addMinutes(10);
        $booking = $this->booking($expiresAt);

        $this->uploadPatch($booking, ['confirmation_expires_at' => now()->addDay()->toIso8601String()], 'applied');

        $this->assertTrue($expiresAt->equalTo($booking->refresh()->confirmation_expires_at));
    }

    public function test_a_booking_made_by_staff_is_confirmed(): void
    {
        $id = (string) Str::ulid();

        $this->upload('PUT', $id, [
            'program_id' => $this->program->getKey(),
            'trip_id' => $this->trip->getKey(),
            'contact_name' => 'Walk-in',
            'contact_email' => null,
            'contact_phone' => null,
            'confirmation_expires_at' => now()->addHour()->toIso8601String(),
        ], 'applied');

        $this->assertTrue(Booking::query()->findOrFail($id)->isConfirmed());
    }

    public function test_moving_an_unconfirmed_booking_confirms_it_within_capacity(): void
    {
        $booking = $this->booking(now()->subMinute(), tickets: 2);

        $this->uploadPatch($booking, ['trip_id' => $this->tripWithCapacity(1)->getKey()], 'rejected');
        $this->assertFalse($booking->refresh()->isConfirmed());

        $this->uploadPatch($booking, ['trip_id' => $this->tripWithCapacity(2)->getKey()], 'applied');
        $this->assertTrue($booking->refresh()->isConfirmed());
    }

    public function test_other_edits_leave_a_booking_on_hold_without_an_email(): void
    {
        $booking = $this->booking(now()->addMinutes(10));

        $this->uploadPatch($booking, ['contact_name' => 'New name'], 'applied');

        $this->assertSame('New name', $booking->refresh()->contact_name);
        $this->assertFalse($booking->isConfirmed());
        Notification::assertNothingSent();
    }

    public function test_confirming_sends_no_email_to_a_checked_in_or_cancelled_guest(): void
    {
        $checkedIn = $this->booking(now()->addMinutes(10));
        Passenger::factory()->create(['booking_id' => $checkedIn->getKey()]);
        $cancelled = $this->booking(now()->addMinutes(10));
        $cancelled->delete();

        $this->uploadPatch($checkedIn, ['confirmation_expires_at' => null], 'applied');
        $this->uploadPatch($cancelled, ['confirmation_expires_at' => null], 'applied');

        $this->assertTrue($checkedIn->refresh()->isConfirmed());
        $this->assertTrue($cancelled->refresh()->trashed());
        Notification::assertNothingSent();
    }

    public function test_confirming_and_editing_together_sends_a_single_email(): void
    {
        $booking = $this->booking(now()->addMinutes(10));

        $this->uploadPatch($booking, ['contact_name' => 'New name', 'confirmation_expires_at' => null], 'applied');

        Notification::assertSentOnDemandTimes(BookingModifiedNotification::class, 0);
        Notification::assertSentOnDemandTimes(BookingConfirmationNotification::class, 1);
    }

    private function tripWithCapacity(int $capacity): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => $capacity])->save();

        return $trip;
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function booking(?\DateTimeInterface $expiresAt, int $tickets = 1, array $attributes = []): Booking
    {
        $booking = Booking::factory()->forTrip($this->trip)->create([
            'confirmation_expires_at' => $expiresAt,
            ...$attributes,
        ]);
        BookingTicket::factory()->count($tickets)->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program),
        ]);

        return $booking;
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function uploadPatch(Booking $booking, array $data, string $status): void
    {
        $this->upload('PATCH', $booking->getKey(), $data, $status);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(string $operation, string $id, array $data, string $status): void
    {
        $this->actingAs($this->user)
            ->postJson('/api/powersync/upload', [
                'crud' => [['op' => $operation, 'type' => 'bookings', 'id' => $id, 'data' => $data]],
            ])
            ->assertOk()
            ->assertJsonPath('results.0.status', $status);
    }
}
