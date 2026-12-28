<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingReactivationNotification;
use App\Notifications\TripCancellationNotification;
use App\Support\Voyages\VoyageLifecycle;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PowerSyncUploadVoyageUncancelTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{0: User, 1: Trip, 2: Voyage, 3: Booking}
     */
    private function readyVoyageWithBooking(): array
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $type = TicketType::factory()->forProgram($program)->create();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);
        $booking = Booking::factory()->forTrip($trip)->create([
            'contact_email' => 'guest@example.com',
            'contact_name' => 'Guest One',
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $type->getKey(),
            'name' => 'Guest One',
            'email' => 'guest@example.com',
        ]);

        return [$user, $trip, $voyage, $booking];
    }

    public function test_cancel_then_uncancel_restores_voyage_and_attributed_bookings(): void
    {
        Notification::fake();

        [$user, $trip, $voyage, $booking] = $this->readyVoyageWithBooking();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'cancelled',
                    ],
                ],
            ],
        ])->assertOk();

        $voyage->refresh();
        $booking->refresh();
        $this->assertSame(VoyageStatus::Cancelled, $voyage->status);
        $this->assertSame(VoyageStatus::Ready->value, $voyage->cancelled_from_status);
        $this->assertSoftDeleted('bookings', ['id' => $booking->getKey()]);
        $this->assertDatabaseHas('bookings', [
            'id' => $booking->getKey(),
            'cancelled_by' => BookingCancelledBy::Staff->value,
            'cancelled_by_voyage_id' => $voyage->getKey(),
        ]);

        Notification::fake();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'ready',
                    ],
                ],
            ],
        ])->assertOk();

        $voyage->refresh();
        $booking->refresh();
        $this->assertSame(VoyageStatus::Ready, $voyage->status);
        $this->assertNull($voyage->cancelled_from_status);
        $this->assertFalse($booking->trashed());
        $this->assertNull($booking->cancelled_by);
        $this->assertNull($booking->cancelled_by_voyage_id);

        Notification::assertSentOnDemand(
            BookingReactivationNotification::class,
            function (BookingReactivationNotification $notification) use ($booking): bool {
                return $notification->booking->getKey() === $booking->getKey();
            },
        );
    }

    public function test_guests_who_never_confirmed_get_no_email_about_the_trip(): void
    {
        Notification::fake();
        [$user, , $voyage, $booking] = $this->readyVoyageWithBooking();
        $booking->update(['confirmation_expires_at' => now()->subMinute()]);

        foreach (['cancelled', 'ready'] as $status) {
            $this->actingAs($user)->postJson('/api/powersync/upload', [
                'crud' => [['op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => ['status' => $status]]],
            ])->assertOk()->assertJsonPath('results.0.status', 'applied');

            $this->assertSame($status === 'cancelled', $booking->refresh()->trashed());
        }

        Notification::assertNothingSent();
    }

    public function test_uncancel_leaves_user_cancelled_bookings_deleted(): void
    {
        Notification::fake();

        [$user, $trip, $voyage, $bookingA] = $this->readyVoyageWithBooking();
        $bookingB = Booking::factory()->forTrip($trip)->create([
            'contact_email' => 'other@example.com',
            'contact_name' => 'Guest Two',
        ]);
        $bookingB->delete();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'cancelled',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertSoftDeleted('bookings', ['id' => $bookingA->getKey()]);
        $this->assertSoftDeleted('bookings', ['id' => $bookingB->getKey()]);
        $this->assertDatabaseHas('bookings', [
            'id' => $bookingA->getKey(),
            'cancelled_by_voyage_id' => $voyage->getKey(),
        ]);
        $this->assertDatabaseHas('bookings', [
            'id' => $bookingB->getKey(),
            'cancelled_by_voyage_id' => null,
        ]);

        Notification::fake();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyage->getKey(),
                    'data' => [
                        'status' => 'ready',
                    ],
                ],
            ],
        ])->assertOk();

        $bookingA->refresh();
        $bookingB->refresh();
        $this->assertFalse($bookingA->trashed());
        $this->assertTrue($bookingB->trashed());
        $this->assertNull($bookingB->cancelled_by_voyage_id);
    }

    #[DataProvider('restorationCasesSharedWithTheClient')]
    public function test_a_trip_can_be_restored_until_the_end_of_its_day(
        string $timezone,
        string $departure,
        string $now,
        bool $restorable,
    ): void {
        Notification::fake();
        [$user, $trip, $voyage, $booking] = $this->readyVoyageWithBooking();
        $trip->program->update(['timezone' => $timezone]);
        $trip->update(['scheduled_departure_at' => $departure]);
        $this->travelTo($now);
        app(VoyageLifecycle::class)->cancel($voyage);

        $response = $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [['op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => ['status' => 'ready']]],
        ])->assertOk();

        $response->assertJsonPath('results.0.status', $restorable ? 'applied' : 'rejected');
        $this->assertSame($restorable ? VoyageStatus::Ready : VoyageStatus::Cancelled, $voyage->refresh()->status);
        $this->assertSame(! $restorable, $booking->refresh()->trashed());
        Notification::assertSentOnDemandTimes(BookingReactivationNotification::class, $restorable ? 1 : 0);
    }

    public function test_a_trip_restored_after_its_time_stays_closed_to_guests_and_sends_no_reminder(): void
    {
        $this->travelTo('2026-06-15T18:15:00Z');
        [$user, $trip, $booking] = $this->tripWithBooking();
        $trip->update(['scheduled_departure_at' => now()->subMinutes(15)]);
        $booking->update(['cancel_token_hash' => hash('sha256', 'token')]);
        Notification::fake();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                ['op' => 'PUT', 'type' => 'voyages', 'id' => $trip->getKey(), 'data' => [
                    'trip_id' => $trip->getKey(),
                    'water_route_id' => $trip->product->water_route_id,
                    'status' => 'cancelled',
                ]],
                ['op' => 'PATCH', 'type' => 'voyages', 'id' => $trip->getKey(), 'data' => ['status' => 'draft']],
            ],
        ])->assertOk()->assertJsonPath('results.*.status', ['applied', 'applied']);
        $this->artisan('bookings:send-departure-reminders')->assertSuccessful();

        $this->assertDatabaseMissing('voyages', ['trip_id' => $trip->getKey(), 'deleted_at' => null]);
        $this->assertFalse($booking->refresh()->trashed());
        $this->assertFalse($trip->refresh()->isPubliclyBookable());
        Notification::assertSentOnDemandTimes(TripCancellationNotification::class, 1);
        Notification::assertSentOnDemandTimes(BookingReactivationNotification::class, 1);
        Notification::assertCount(2);
    }

    public function test_undoing_a_cancellation_offline_leaves_a_departure_that_left_meanwhile(): void
    {
        Notification::fake();
        [$user, , $voyage] = $this->readyVoyageWithBooking();
        $voyage->update(['status' => VoyageStatus::Underway, 'started_at' => now()]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => array_map(
                static fn (string $status): array => [
                    'op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => ['status' => $status],
                ],
                ['cancelled', 'ready'],
            ),
        ])->assertOk()->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertSame(VoyageStatus::Underway, $voyage->refresh()->status);
        $this->assertNotNull($voyage->started_at);
        Notification::assertNothingSent();
    }

    public function test_undoing_a_departure_offline_leaves_a_trip_that_was_cancelled_meanwhile(): void
    {
        Notification::fake();
        [$user, , $voyage, $booking] = $this->readyVoyageWithBooking();
        app(VoyageLifecycle::class)->cancel($voyage);
        Notification::fake();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => array_map(
                static fn (array $data): array => [
                    'op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => $data,
                ],
                [
                    ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z'],
                    ['status' => 'ready', 'started_at' => null],
                ],
            ),
        ])->assertOk()
            ->assertJsonPath('results.*.status', ['rejected', 'rejected'])
            ->assertJsonPath('results.1.errors.voyage', ['This voyage was cancelled meanwhile: it stays cancelled.']);

        $this->assertSame(VoyageStatus::Cancelled, $voyage->refresh()->status);
        $this->assertSoftDeleted($booking);
        Notification::assertNothingSent();
    }

    public function test_uncancel_phantom_voyage_deletes_voyage_and_restores_bookings(): void
    {
        Notification::fake();

        [$user, $trip, $booking] = $this->tripWithBooking();
        $voyageId = (string) Str::ulid();
        $waterRouteId = (string) $trip->product->water_route_id;

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'voyages',
                    'id' => $voyageId,
                    'data' => [
                        'trip_id' => $trip->getKey(),
                        'water_route_id' => $waterRouteId,
                        'status' => 'cancelled',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseHas('voyages', [
            'id' => $voyageId,
            'status' => VoyageStatus::Cancelled->value,
            'cancelled_from_status' => null,
        ]);
        $this->assertSoftDeleted('bookings', ['id' => $booking->getKey()]);

        Notification::fake();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'voyages',
                    'id' => $voyageId,
                    'data' => [
                        'status' => 'ready',
                    ],
                ],
            ],
        ])->assertOk();

        $this->assertSoftDeleted('voyages', ['id' => $voyageId]);
        $booking->refresh();
        $this->assertFalse($booking->trashed());
        $this->assertNull($booking->cancelled_by_voyage_id);

        Notification::assertSentOnDemand(
            BookingReactivationNotification::class,
            function (BookingReactivationNotification $notification) use ($booking): bool {
                return $notification->booking->getKey() === $booking->getKey();
            },
        );
    }

    /**
     * @return array<string, array{timezone: string, departure: string, now: string, restorable: bool}>
     */
    public static function restorationCasesSharedWithTheClient(): array
    {
        $json = file_get_contents(__DIR__.'/../Fixtures/trip-restoration-cases.json');
        ['cases' => $cases] = json_decode((string) $json, true, flags: JSON_THROW_ON_ERROR);

        return array_map(
            static fn (array $case): array => Arr::except($case, 'name'),
            array_column($cases, null, 'name'),
        );
    }

    /**
     * @return array{0: User, 1: Trip, 2: Booking}
     */
    private function tripWithBooking(): array
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $type = TicketType::factory()->forProgram($program)->create();
        $booking = Booking::factory()->forTrip($trip)->create([
            'contact_email' => 'guest@example.com',
            'contact_name' => 'Guest One',
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $type->getKey(),
            'name' => 'Guest One',
            'email' => 'guest@example.com',
        ]);

        return [$user, $trip, $booking];
    }
}
