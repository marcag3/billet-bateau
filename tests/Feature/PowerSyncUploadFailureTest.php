<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingModifiedNotification;
use App\Notifications\BookingReactivationNotification;
use App\Notifications\TripCancellationNotification;
use App\PowerSync\RefusedByDatabase;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\SendQueuedNotifications;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use PDOException;
use Tests\TestCase;

class PowerSyncUploadFailureTest extends TestCase
{
    use RefreshDatabase;

    public function test_returns_500_on_a_transient_database_error_so_the_client_retries(): void
    {
        Exceptions::fake();
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $attempts = 0;
        Passenger::creating(function () use (&$attempts): void {
            if (++$attempts === 1) {
                throw $this->databaseError('40P01', 'deadlock detected');
            }
        });
        $entry = [
            'op' => 'PUT',
            'type' => 'passengers',
            'id' => $booking->getKey(),
            'data' => ['voyage_id' => $voyage->getKey(), 'name' => 'Guest', 'booking_id' => $booking->getKey()],
        ];

        $this->upload($user, $entry)->assertInternalServerError();
        $this->assertDatabaseCount('passengers', 0);

        $this->upload($user, $entry)->assertOk()->assertJsonPath('results.0.status', 'applied');
        $this->assertDatabaseHas('passengers', ['id' => $booking->getKey()]);
    }

    public function test_rejects_a_constraint_violation_without_exposing_sql(): void
    {
        Exceptions::fake();
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        Passenger::creating(function (): void {
            throw $this->databaseError('23505', 'duplicate key value violates unique constraint');
        });

        $response = $this->upload($user, [
            'op' => 'PUT',
            'type' => 'passengers',
            'id' => $booking->getKey(),
            'data' => ['voyage_id' => $voyage->getKey(), 'name' => 'Guest', 'booking_id' => $booking->getKey()],
        ]);

        $response->assertOk()
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['error' => ['This change could not be saved.']]);
        $this->assertDatabaseCount('passengers', 0);
        Exceptions::assertReported(RefusedByDatabase::class);
    }

    public function test_rejects_a_date_in_an_unexpected_format_and_applies_the_rest_of_the_batch(): void
    {
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();

        $response = $this->upload(
            $user,
            [
                'op' => 'PATCH',
                'type' => 'voyages',
                'id' => $voyage->getKey(),
                'data' => ['status' => 'underway', 'started_at' => '2026-12-24T08:10:25+00:00'],
            ],
            [
                'op' => 'PATCH',
                'type' => 'bookings',
                'id' => $booking->getKey(),
                'data' => ['contact_name' => 'New name'],
            ],
        );

        $response->assertOk()
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['date' => ['A date in this change is not valid.']])
            ->assertJsonPath('results.1.status', 'applied');
        $this->assertDatabaseHas('voyages', ['id' => $voyage->getKey(), 'status' => 'ready', 'started_at' => null]);
        $this->assertDatabaseHas('bookings', ['id' => $booking->getKey(), 'contact_name' => 'New name']);
    }

    public function test_booking_emails_are_queued_instead_of_sent_during_the_upload(): void
    {
        Queue::fake([SendQueuedNotifications::class]);
        [$user, $voyage, $booking] = $this->readyVoyageWithBooking();
        $patches = [
            ['bookings', $booking->getKey(), ['contact_name' => 'New name']],
            ['voyages', $voyage->getKey(), ['status' => 'cancelled']],
            ['voyages', $voyage->getKey(), ['status' => 'ready']],
        ];

        foreach ($patches as [$type, $id, $data]) {
            $this->upload($user, ['op' => 'PATCH', 'type' => $type, 'id' => $id, 'data' => $data])
                ->assertOk()
                ->assertJsonPath('results.0.status', 'applied');
        }

        $this->assertSame([
            BookingModifiedNotification::class,
            TripCancellationNotification::class,
            BookingReactivationNotification::class,
        ], Queue::pushed(SendQueuedNotifications::class)
            ->map(fn (SendQueuedNotifications $job): string => $job->notification::class)
            ->all());
    }

    /**
     * @return array{0: User, 1: Voyage, 2: Booking}
     */
    private function readyVoyageWithBooking(): array
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $booking = Booking::factory()->forTrip($trip)->create(['contact_email' => 'guest@example.com']);
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);

        return [$user, $voyage, $booking];
    }

    private function databaseError(string $sqlState, string $message): QueryException
    {
        $error = new class($message, $sqlState) extends PDOException
        {
            public function __construct(string $message, string $sqlState)
            {
                parent::__construct($message);
                $this->code = $sqlState;
            }
        };

        return new QueryException('pgsql', 'insert into passengers', [], $error);
    }

    /**
     * @param  array<string, mixed>  ...$entries
     */
    private function upload(User $user, array ...$entries): TestResponse
    {
        return $this->actingAs($user)->postJson('/api/powersync/upload', ['crud' => $entries]);
    }
}
