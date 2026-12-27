<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * A device was offline during a trip. It syncs after another one marked the departure as arrived.
 */
class PowerSyncUploadArrivedDepartureTest extends TestCase
{
    use RefreshDatabase;

    private const string ARRIVED = 'This departure had already arrived. This guest was added to its manifest: check that they were on board.';

    private User $staff;

    private Program $program;

    private TicketType $ticketType;

    private Trip $trip;

    private Voyage $voyage;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-07-10 14:00:00');

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create();
        $this->trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create([
            'scheduled_departure_at' => now(),
        ]);
        $this->trip->product->update(['capacity' => 10]);
        $this->voyage = Voyage::factory()->forTrip($this->trip)->create([
            'status' => VoyageStatus::Underway,
            'started_at' => now(),
        ]);
        $this->booking = Booking::factory()->forTrip($this->trip)->create();
        BookingTicket::factory()->count(2)->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);
    }

    public function test_guest_boarded_offline_is_added_to_the_manifest_with_a_warning(): void
    {
        Notification::fake();
        $this->booking->update(['confirmation_expires_at' => now()->subMinute()]);
        [$ticket, $absentTicket] = $this->booking->bookingTickets;
        $crud = [
            ...$this->boarding($ticket),
            $this->entry('PATCH', 'bookings', $this->booking->getKey(), ['confirmation_expires_at' => null]),
            $this->entry('PATCH', 'booking_tickets', $absentTicket->getKey(), ['released_at' => now()->toIso8601String()]),
        ];
        $this->arrive();

        $first = $this->upload($crud);
        $this->travel(1)->minutes();
        $replayed = $this->upload($crud);

        $first->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'applied'])
            ->assertJsonPath('results.*.warnings', [null, [self::ARRIVED], null, null]);
        $this->assertSame($first->json(), $replayed->json());

        $passenger = Passenger::query()->sole();
        $this->assertSame($this->voyage->getKey(), $passenger->voyage_id);
        $this->assertSame($ticket->getKey(), $passenger->booking_ticket_id);
        $this->assertSame($this->booking->getKey(), $passenger->check_in_id);
        $this->assertTrue($this->booking->fresh()->isConfirmed());
        $this->assertSame(VoyageStatus::Completed, $this->voyage->fresh()->status);
        Notification::assertNothingSent();
    }

    public function test_walk_in_created_offline_is_added_to_the_manifest(): void
    {
        $this->arrive();
        $ticket = new BookingTicket([
            'id' => (string) Str::ulid(),
            'booking_id' => (string) Str::ulid(),
            'name' => 'Walk-in',
        ]);

        $this->upload([
            $this->entry('PUT', 'bookings', $ticket->booking_id, [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'contact_name' => 'Walk-in',
            ]),
            $this->entry('PUT', 'booking_tickets', $ticket->getKey(), [
                'booking_id' => $ticket->booking_id,
                'ticket_type_id' => $this->ticketType->getKey(),
                'name' => 'Walk-in',
                'country' => 'CA',
                'custom_fields' => [],
            ]),
            ...$this->boarding($ticket),
        ])
            ->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'applied'])
            ->assertJsonPath('results.3.warnings', [self::ARRIVED]);

        $this->assertDatabaseHas('passengers', [
            'voyage_id' => $this->voyage->getKey(),
            'booking_ticket_id' => $ticket->getKey(),
        ]);
    }

    public function test_guest_whose_booking_was_cancelled_meanwhile_is_added_with_both_warnings(): void
    {
        $this->booking->delete();
        $this->arrive();

        $this->upload($this->boarding($this->booking->bookingTickets->first()))
            ->assertJsonPath('results.1.warnings', [
                'This booking had been cancelled. This guest stays on the manifest, and the booking stays cancelled.',
                self::ARRIVED,
            ]);

        $this->assertDatabaseHas('passengers', ['booking_id' => $this->booking->getKey()]);
        $this->assertSoftDeleted($this->booking);
    }

    public function test_rest_of_a_group_boarded_by_a_second_device_joins_the_same_check_in(): void
    {
        [$first, $second] = $this->booking->bookingTickets;
        $this->upload($this->boarding($first));
        $this->arrive();

        $this->upload($this->boarding($second))
            ->assertJsonPath('results.*.status', ['applied', 'applied'])
            ->assertJsonPath('results.*.warnings', [null, [self::ARRIVED]]);

        $this->assertSame(2, CheckIn::query()->sole()->passengers()->count());
    }

    public function test_whoever_was_on_the_manifest_at_the_arrival_cannot_be_changed_or_removed(): void
    {
        [$checkIn, $passenger] = $this->boarding($this->booking->bookingTickets->first());
        $this->upload([$checkIn, $passenger]);
        $this->arrive();

        $this->upload([
            $this->entry('PATCH', 'passengers', $passenger['id'], ['name' => 'Someone Else']),
            $this->entry('PUT', 'passengers', $passenger['id'], [...$passenger['data'], 'name' => 'Someone Else']),
            $this->entry('DELETE', 'passengers', $passenger['id'], []),
            $this->entry('DELETE', 'check_ins', $checkIn['id'], []),
        ])
            // Staff read one refusal: the check-in stays because the passenger does.
            ->assertJsonPath('results.*.status', ['rejected', 'rejected', 'rejected', 'applied'])
            ->assertJsonPath('results.2.errors.voyage', ['Passengers cannot be changed after the departure has arrived.']);

        $this->assertDatabaseHas('passengers', [
            'id' => $passenger['id'],
            'name' => $passenger['data']['name'],
            'check_in_id' => $checkIn['id'],
        ]);
    }

    public function test_check_in_undone_offline_leaves_nobody_on_the_manifest(): void
    {
        [$checkIn, $passenger] = $this->boarding($this->booking->bookingTickets->first());
        [, $laterPassenger] = $this->boarding($this->booking->bookingTickets->first());
        $undoOf = fn (array $passenger): array => [
            $this->entry('DELETE', 'passengers', $passenger['id'], []),
            $this->entry('DELETE', 'check_ins', $checkIn['id'], []),
        ];
        $this->arrive();

        $this->upload([$checkIn, $passenger, ...$undoOf($passenger)])
            ->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'applied'])
            ->assertJsonPath('results.*.warnings', [null, null, null, null]);
        $this->assertDatabaseEmpty('passengers');

        // The connection dropped between the check-in and its undoing.
        $this->upload([$checkIn, $laterPassenger])->assertJsonPath('results.1.warnings', [self::ARRIVED]);
        $this->upload($undoOf($laterPassenger))->assertJsonPath('results.*.status', ['applied', 'applied']);
        $this->assertDatabaseEmpty('passengers');
        $this->assertDatabaseEmpty('check_ins');
    }

    public function test_late_start_does_not_bring_the_departure_back_and_keeps_its_boat_and_guide(): void
    {
        $boat = Boat::factory()->create(['program_id' => $this->program->getKey()]);
        $guide = Guide::factory()->create(['program_id' => $this->program->getKey()]);
        $this->voyage->boats()->attach($boat, ['id' => (string) Str::ulid()]);
        $this->voyage->guides()->attach($guide, ['id' => (string) Str::ulid()]);
        $this->arrive();
        $arrivedAt = $this->voyage->fresh()->arrived_at;

        $this->upload([
            $this->entry('DELETE', 'voyage_boat', DB::table('voyage_boat')->value('id'), []),
            $this->entry('DELETE', 'voyage_guide', DB::table('voyage_guide')->value('id'), []),
            $this->boatAssignment($this->voyage->getKey(), $boat),
            $this->guideAssignment($this->voyage->getKey(), $guide),
            $this->start($this->voyage->getKey()),
        ])
            ->assertJsonPath('results.*.status', array_fill(0, 5, 'rejected'))
            ->assertJsonPath('results.4.errors.voyage', ['A completed departure cannot be modified.']);

        $this->voyage->refresh();
        $this->assertSame(VoyageStatus::Completed, $this->voyage->status);
        $this->assertEquals($arrivedAt, $this->voyage->arrived_at);
        $this->assertSame([$boat->getKey()], $this->voyage->boats->modelKeys());
        $this->assertSame([$guide->getKey()], $this->voyage->guides->modelKeys());
    }

    public function test_whole_trip_sent_again_after_its_arrival_changes_nothing(): void
    {
        $this->voyage->delete();
        $voyageId = $this->trip->getKey();
        $crud = [
            $this->entry('PUT', 'voyages', $voyageId, [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'water_route_id' => $this->voyage->water_route_id,
                'status' => 'ready',
            ]),
            ...$this->boarding($this->booking->bookingTickets->first(), $voyageId),
            $this->boatAssignment($voyageId, Boat::factory()->create(['program_id' => $this->program->getKey()])),
            $this->guideAssignment($voyageId, Guide::factory()->create(['program_id' => $this->program->getKey()])),
            $this->start($voyageId),
            $this->entry('PATCH', 'voyages', $voyageId, [
                'status' => 'completed',
                'arrived_at' => '2026-07-10T15:02:03.456Z',
            ]),
        ];

        $first = $this->upload($crud)
            ->assertJsonPath('results.*.status', array_fill(0, 7, 'applied'))
            ->assertJsonPath('results.*.warnings', array_fill(0, 7, null));
        $manifest = Voyage::query()->with('passengers', 'checkIns', 'boats', 'guides')->findOrFail($voyageId);

        $this->travel(1)->minutes();
        $this->assertSame($first->json(), $this->upload($crud)->json());
        $this->assertEquals($manifest->toArray(), $manifest->fresh(['passengers', 'checkIns', 'boats', 'guides'])->toArray());
    }

    public function test_non_member_cannot_add_anyone(): void
    {
        $this->arrive();

        $this->upload($this->boarding($this->booking->bookingTickets->first()), User::factory()->create())
            ->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertDatabaseEmpty('check_ins');
        $this->assertDatabaseEmpty('passengers');
    }

    /**
     * Another device marks the arrival, some time before the next upload.
     */
    private function arrive(): void
    {
        $this->travel(1)->hours();
        $this->voyage->update(['status' => VoyageStatus::Completed, 'arrived_at' => now()]);
        $this->travel(1)->minutes();
    }

    /**
     * What the control panel sends to board one ticket.
     *
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function boarding(BookingTicket $ticket, ?string $voyageId = null): array
    {
        $voyageId ??= $this->voyage->getKey();

        return [
            $this->entry('PUT', 'check_ins', $ticket->booking_id, [
                'booking_id' => $ticket->booking_id,
                'voyage_id' => $voyageId,
            ]),
            $this->entry('PUT', 'passengers', (string) Str::ulid(), [
                'voyage_id' => $voyageId,
                'name' => $ticket->name,
                'booking_id' => $ticket->booking_id,
                'booking_ticket_id' => $ticket->getKey(),
                'check_in_id' => $ticket->booking_id,
            ]),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function boatAssignment(string $voyageId, Boat $boat): array
    {
        return $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), [
            'voyage_id' => $voyageId,
            'boat_id' => $boat->getKey(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function guideAssignment(string $voyageId, Guide $guide): array
    {
        return $this->entry('PUT', 'voyage_guide', (string) Str::ulid(), [
            'voyage_id' => $voyageId,
            'guide_id' => $guide->getKey(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function start(string $voyageId): array
    {
        return $this->entry('PATCH', 'voyages', $voyageId, [
            'status' => 'underway',
            'started_at' => '2026-07-10T14:01:02.345Z',
        ]);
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
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud, ?User $user = null): TestResponse
    {
        return $this->actingAs($user ?? $this->staff)
            ->postJson('/api/powersync/upload', ['crud' => $crud])
            ->assertOk()
            ->assertJsonCount(count($crud), 'results');
    }
}
