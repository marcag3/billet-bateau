<?php

namespace Tests\Feature;

use App\Actions\CancelPublicBookingAction;
use App\Enums\BookingCancelledBy;
use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Uploads as an offline device sends them once it reconnects: a whole day at once, sometimes twice.
 */
class PowerSyncUploadOfflineReplayTest extends TestCase
{
    use RefreshDatabase;

    public function test_replayed_day_after_a_lost_response_applies_without_duplicates(): void
    {
        [$user, $trip] = $this->managedTrip();
        $boat = Boat::factory()->create(['program_id' => $trip->program_id]);
        $ticketType = TicketType::factory()->create(['program_id' => $trip->program_id]);
        $voyageId = (string) Str::ulid();
        $bookingId = (string) Str::ulid();
        $ticketId = (string) Str::ulid();
        $crud = [
            $this->entry('PUT', 'bookings', $bookingId, [
                'program_id' => $trip->program_id,
                'trip_id' => $trip->getKey(),
                'contact_name' => 'Walk-in',
            ]),
            $this->ticketPut($ticketId, $bookingId, $ticketType),
            $this->entry('PUT', 'voyages', $voyageId, [
                'program_id' => $trip->program_id,
                'trip_id' => $trip->getKey(),
                'water_route_id' => $trip->product->water_route_id,
                'status' => 'ready',
            ]),
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), [
                'voyage_id' => $voyageId,
                'boat_id' => $boat->getKey(),
            ]),
            $this->entry('PUT', 'check_ins', $bookingId, [
                'booking_id' => $bookingId,
                'voyage_id' => $voyageId,
            ]),
            $this->passengerPut($voyageId, $bookingId, $ticketId),
            $this->entry('PATCH', 'voyages', $voyageId, [
                'status' => 'underway',
                'started_at' => '2026-07-01T14:00:00.000Z',
            ]),
        ];

        $this->upload($user, $crud)->assertJsonMissing(['status' => 'rejected']);
        $this->upload($user, $crud)->assertJsonMissing(['status' => 'rejected']);

        $this->assertDatabaseCount('bookings', 1);
        $this->assertDatabaseCount('booking_tickets', 1);
        $this->assertDatabaseCount('voyage_boat', 1);
        $this->assertDatabaseCount('check_ins', 1);
        $this->assertDatabaseCount('passengers', 1);
        $this->assertSame(VoyageStatus::Underway, Voyage::query()->findOrFail($voyageId)->status);
    }

    public function test_booking_cancelled_by_its_guest_stays_cancelled_when_its_creation_is_sent_again(): void
    {
        [$user, $trip] = $this->managedTrip();
        $sale = $this->sale($trip);
        $this->upload($user, $sale);
        app(CancelPublicBookingAction::class)->cancelBooking(Booking::query()->sole(), 'booking');
        Notification::fake();

        $this->upload($user, $sale)->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertSame(BookingCancelledBy::Customer, Booking::onlyTrashed()->sole()->cancelled_by);
        Notification::assertNothingSent();
    }

    public function test_booking_cancelled_on_another_device_stays_cancelled_when_its_creation_is_sent_again(): void
    {
        [$user, $trip] = $this->managedTrip();
        $sale = $this->sale($trip);
        $this->upload($user, $sale);
        $this->upload($user, [$this->entry('PATCH', 'bookings', $sale[0]['id'], ['deleted_at' => now()->toIso8601String()])]);
        Notification::fake();

        $this->upload($user, $sale)->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertSame(BookingCancelledBy::Staff, Booking::onlyTrashed()->sole()->cancelled_by);
        Notification::assertNothingSent();
    }

    public function test_booking_moved_to_another_trip_stays_there_when_its_creation_is_sent_again(): void
    {
        [$user, $trip] = $this->managedTrip();
        $otherTrip = Trip::factory()->withWaterRoute()->forProgram($trip->program)->create();
        $sale = $this->sale($trip);
        $this->upload($user, $sale);
        $this->upload($user, [$this->entry('PATCH', 'bookings', $sale[0]['id'], ['trip_id' => $otherTrip->getKey()])]);
        Notification::fake();

        $this->upload($user, $sale)->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertSame($otherTrip->getKey(), Booking::query()->sole()->trip_id);
        Notification::assertNothingSent();
    }

    public function test_corrected_contact_and_ticket_are_kept_when_their_creation_is_sent_again(): void
    {
        [$user, $trip] = $this->managedTrip();
        $sale = $this->sale($trip);
        $this->upload($user, $sale);
        $contact = ['contact_name' => 'Marie Roy', 'contact_email' => 'roy@example.com', 'contact_phone' => '418 555-0100'];
        $guest = ['name' => 'Marie Roy', 'email' => 'roy@example.com', 'country' => 'FR'];
        $this->upload($user, [
            $this->entry('PATCH', 'bookings', $sale[0]['id'], $contact),
            $this->entry('PATCH', 'booking_tickets', $sale[1]['id'], $guest),
        ]);
        Notification::fake();

        $this->upload($user, $sale)->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertDatabaseHas('bookings', ['id' => $sale[0]['id'], ...$contact]);
        $this->assertDatabaseHas('booking_tickets', ['id' => $sale[1]['id'], ...$guest]);
        Notification::assertNothingSent();
    }

    public function test_booking_created_then_changed_in_one_batch_keeps_its_changes_when_the_batch_is_sent_again(): void
    {
        [$user, $trip] = $this->managedTrip();
        $otherTrip = Trip::factory()->withWaterRoute()->forProgram($trip->program)->create();
        $sale = $this->sale($trip);
        $crud = [
            ...$sale,
            $this->entry('PATCH', 'bookings', $sale[0]['id'], ['trip_id' => $otherTrip->getKey(), 'contact_name' => 'Marie Roy']),
        ];
        $expected = ['id' => $sale[0]['id'], 'trip_id' => $otherTrip->getKey(), 'contact_name' => 'Marie Roy'];

        $this->upload($user, $crud)->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);
        $this->assertDatabaseHas('bookings', $expected);
        Notification::fake();

        $this->upload($user, $crud)->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);

        $this->assertDatabaseHas('bookings', $expected);
        Notification::assertNothingSent();
    }

    public function test_creation_sent_again_is_refused_once_the_user_left_the_program(): void
    {
        [$user, $trip] = $this->managedTrip();
        $sale = $this->sale($trip);
        $this->upload($user, $sale);
        $trip->program->users()->detach($user);

        $this->upload($user, $sale)
            ->assertJsonPath('results.*.status', ['rejected', 'rejected'])
            ->assertJsonPath('results.*.errors.authorization.0', array_fill(0, 2, 'This action is unauthorized.'));
    }

    #[DataProvider('deletionsThatRemoveThePassenger')]
    public function test_replayed_change_to_a_passenger_deleted_afterwards_is_not_rejected(string $deletedType): void
    {
        [$user, $trip] = $this->managedTrip();
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);
        $passenger = Passenger::factory()->create(['voyage_id' => $voyage->getKey()]);
        $deletedId = $deletedType === 'voyages' ? $voyage->getKey() : $passenger->getKey();
        $crud = [
            $this->entry('PATCH', 'passengers', $passenger->getKey(), ['notes' => 'Window seat']),
            $this->entry('DELETE', $deletedType, $deletedId, []),
        ];

        $this->upload($user, $crud)->assertJsonPath('results.*.status', ['applied', 'applied']);
        $this->upload($user, $crud)->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertModelMissing($passenger);
    }

    /**
     * @return array<string, array{string}>
     */
    public static function deletionsThatRemoveThePassenger(): array
    {
        return [
            'the passenger' => ['passengers'],
            'their departure' => ['voyages'],
        ];
    }

    public function test_walk_in_who_boarded_stays_on_manifest_when_the_trip_sold_out_online(): void
    {
        [$user, $trip] = $this->managedTrip();
        $trip->product->update(['capacity' => 1]);
        $ticketType = TicketType::factory()->create(['program_id' => $trip->program_id]);
        BookingTicket::factory()->create([
            'booking_id' => Booking::factory()->forTrip($trip)->create()->getKey(),
            'ticket_type_id' => $ticketType->getKey(),
        ]);
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);
        $bookingId = (string) Str::ulid();
        $ticketId = (string) Str::ulid();

        $response = $this->upload($user, [
            $this->entry('PUT', 'bookings', $bookingId, [
                'program_id' => $trip->program_id,
                'trip_id' => $trip->getKey(),
                'contact_name' => 'Walk-in',
            ]),
            $this->ticketPut($ticketId, $bookingId, $ticketType),
            $this->passengerPut($voyage->getKey(), $bookingId, $ticketId),
        ]);

        $response->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.1.status', 'rejected')
            ->assertJsonPath('results.2.status', 'applied');
        $this->assertDatabaseMissing('booking_tickets', ['id' => $ticketId]);
        $this->assertDatabaseHas('passengers', [
            'voyage_id' => $voyage->getKey(),
            'booking_id' => $bookingId,
            'booking_ticket_id' => null,
        ]);
    }

    public function test_departure_without_a_boat_is_rejected_and_stays_ready(): void
    {
        [$user, $trip] = $this->managedTrip();
        $voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);

        $response = $this->upload($user, [
            $this->entry('PATCH', 'voyages', $voyage->getKey(), [
                'status' => 'underway',
                'started_at' => '2026-07-01T14:00:00.000Z',
            ]),
        ]);

        $response->assertJsonPath('results.0.status', 'rejected');
        $voyage->refresh();
        $this->assertSame(VoyageStatus::Ready, $voyage->status);
        $this->assertNull($voyage->started_at);
    }

    public function test_deleting_an_underway_departure_is_rejected_and_keeps_its_manifest(): void
    {
        [$user, $trip] = $this->managedTrip();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Underway,
            'started_at' => now(),
        ]);
        $passenger = Passenger::factory()->forVoyage($voyage)->create();

        $response = $this->upload($user, [
            ['op' => 'DELETE', 'type' => 'voyages', 'id' => $voyage->getKey()],
        ]);

        $response->assertJsonPath('results.0.status', 'rejected');
        $this->assertModelExists($voyage);
        $this->assertModelExists($passenger);
    }

    /**
     * @return array{0: User, 1: Trip}
     */
    private function managedTrip(): array
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create();

        return [$user, $trip];
    }

    /**
     * A booking with an email address, and its ticket.
     *
     * @return list<array<string, mixed>>
     */
    private function sale(Trip $trip): array
    {
        $bookingId = (string) Str::ulid();

        return [
            $this->entry('PUT', 'bookings', $bookingId, [
                'program_id' => $trip->program_id,
                'trip_id' => $trip->getKey(),
                'contact_name' => 'Marie Tremblay',
                'contact_email' => 'marie@example.com',
            ]),
            $this->ticketPut((string) Str::ulid(), $bookingId, TicketType::factory()->create(['program_id' => $trip->program_id])),
        ];
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(User $user, array $crud): TestResponse
    {
        return $this->actingAs($user)
            ->postJson('/api/powersync/upload', ['crud' => $crud])
            ->assertOk()
            ->assertJsonCount(count($crud), 'results');
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, array $data): array
    {
        return ['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data];
    }

    /**
     * @return array<string, mixed>
     */
    private function ticketPut(string $ticketId, string $bookingId, TicketType $ticketType): array
    {
        return $this->entry('PUT', 'booking_tickets', $ticketId, [
            'booking_id' => $bookingId,
            'ticket_type_id' => $ticketType->getKey(),
            'name' => 'Walk-in',
            'country' => 'CA',
            'custom_fields' => [],
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function passengerPut(string $voyageId, string $bookingId, string $ticketId): array
    {
        return $this->entry('PUT', 'passengers', (string) Str::ulid(), [
            'voyage_id' => $voyageId,
            'name' => 'Walk-in',
            'booking_id' => $bookingId,
            'booking_ticket_id' => $ticketId,
        ]);
    }
}
