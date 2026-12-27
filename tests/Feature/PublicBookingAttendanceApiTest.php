<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class PublicBookingAttendanceApiTest extends TestCase
{
    use RefreshDatabase;

    private string $token;

    private Trip $trip;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->freezeSecond();
        $this->token = Str::random(64);
        $program = Program::factory()->withOwner(User::factory()->create())->create();
        $this->trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addDay()]);
        $this->booking = Booking::factory()->forTrip($this->trip)->create([
            'cancel_token_hash' => hash('sha256', $this->token),
        ]);
    }

    public function test_opening_the_link_does_not_answer_for_the_guest(): void
    {
        $this->getJson($this->url())
            ->assertOk()
            ->assertJsonPath('valid', true)
            ->assertJsonPath('data.id', $this->booking->id)
            ->assertJsonPath('data.attendance_confirmed', false);

        $this->assertNull($this->booking->refresh()->attendance_confirmed_at);
    }

    public function test_guest_confirms_once_and_can_still_cancel(): void
    {
        $confirmedAt = now();
        $this->postJson($this->url())->assertOk()->assertJsonPath('data.attendance_confirmed', true);

        $this->travel(5)->minutes();
        $this->postJson($this->url())->assertOk();
        $this->assertTrue($confirmedAt->equalTo($this->booking->refresh()->attendance_confirmed_at));

        $this->getJson("/api/public/bookings/cancel/{$this->token}")->assertJsonPath('valid', true);
    }

    public function test_guest_cannot_confirm_from_the_arrival_deadline_on(): void
    {
        $this->travelTo($this->trip->scheduled_departure_at->subMinutes(5));

        $this->assertRefused('past_deadline');
    }

    public function test_guest_cannot_confirm_once_checked_in(): void
    {
        $voyage = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Draft]);
        Passenger::factory()->forVoyage($voyage)->create(['booking_id' => $this->booking->getKey()]);

        $this->assertRefused('checked_in');
    }

    public function test_guest_cannot_answer_before_confirming_their_booking(): void
    {
        $this->booking->update(['confirmation_expires_at' => now()->addMinutes(10)]);

        $this->assertRefused('invalid');
    }

    public function test_guest_cannot_confirm_a_cancelled_booking(): void
    {
        $this->booking->delete();

        $this->assertRefused('invalid');
    }

    private function assertRefused(string $reason): void
    {
        $this->getJson($this->url())
            ->assertOk()
            ->assertJsonPath('valid', false)
            ->assertJsonPath('reason', $reason);
        $this->postJson($this->url())->assertUnprocessable()->assertJsonValidationErrors(['token']);

        $this->assertNull(Booking::withTrashed()->findOrFail($this->booking->id)->attendance_confirmed_at);
    }

    private function url(): string
    {
        return "/api/public/bookings/confirm/{$this->token}";
    }
}
