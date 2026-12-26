<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

class PowerSyncUploadReminderFollowUpTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    private Program $program;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->freezeSecond();

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create();
        $this->booking = Booking::factory()->forTrip($this->trip())->create([
            'early_reminder_sent_at' => now()->subDay(),
            'morning_reminder_sent_at' => now()->subHour(),
            'attendance_confirmed_at' => now()->subHour(),
        ]);
    }

    public function test_moving_a_booking_to_another_trip_starts_its_reminders_over(): void
    {
        $this->uploadPatch('bookings', $this->booking->id, ['trip_id' => $this->trip()->id]);

        $this->assertFollowUpReset();
        $this->assertTrue(now()->equalTo($this->booking->departure_informed_at));
    }

    public function test_reactivating_a_booking_starts_its_reminders_over(): void
    {
        $this->booking->delete();

        $this->uploadPatch('bookings', $this->booking->id, ['deleted_at' => null]);

        $this->assertFollowUpReset();
        $this->assertTrue(now()->equalTo($this->booking->departure_informed_at));
    }

    public function test_rescheduling_a_trip_starts_reminders_over_with_the_new_time(): void
    {
        $this->uploadPatch('trips', $this->booking->trip_id, [
            'scheduled_departure_at' => now()->addDays(10)->format('Y-m-d\TH:i:s.v\Z'),
        ]);

        $this->assertFollowUpReset();
        $this->assertTrue(now()->equalTo($this->booking->departure_informed_at));
    }

    public function test_other_edits_keep_the_reminders_and_the_answer(): void
    {
        $this->uploadPatch('bookings', $this->booking->id, [
            'contact_name' => 'New name',
            'attendance_confirmed_at' => null,
        ]);
        $this->uploadPatch('trips', $this->booking->trip_id, ['product_id' => $this->booking->trip->product_id]);

        $this->booking->refresh();
        $this->assertSame('New name', $this->booking->contact_name);
        $this->assertNotNull($this->booking->early_reminder_sent_at);
        $this->assertNotNull($this->booking->attendance_confirmed_at);
    }

    private function trip(): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addDays(5)]);
        $trip->product->forceFill(['capacity' => 10])->save();

        return $trip;
    }

    private function assertFollowUpReset(): void
    {
        $this->booking->refresh();
        $this->assertFalse($this->booking->trashed());
        $this->assertNull($this->booking->early_reminder_sent_at);
        $this->assertNull($this->booking->morning_reminder_sent_at);
        $this->assertNull($this->booking->attendance_confirmed_at);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function uploadPatch(string $type, string $id, array $data): void
    {
        $this->actingAs($this->user)
            ->postJson('/api/powersync/upload', [
                'crud' => [['op' => 'PATCH', 'type' => $type, 'id' => $id, 'data' => $data]],
            ])
            ->assertOk()
            ->assertJsonPath('results.0.status', 'applied');
    }
}
