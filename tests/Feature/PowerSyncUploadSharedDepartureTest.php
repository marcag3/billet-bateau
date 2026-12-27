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
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Two devices offline each create the departure of the same trip. An up-to-date one gives it the id of
 * the trip; one that was not updated, or a queue from before, gives it an id of its own.
 */
class PowerSyncUploadSharedDepartureTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Trip $trip;

    /** @var list<BookingTicket> */
    private array $tickets;

    private Boat $boat;

    private Guide $guide;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $program = Program::factory()->withOwner($this->staff)->create();
        $this->trip = Trip::factory()->withWaterRoute()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $this->trip->product->update(['capacity' => 10]);
        $ticketType = TicketType::factory()->forProgram($program)->create();
        $this->tickets = array_map(fn (): BookingTicket => BookingTicket::factory()->create([
            'booking_id' => Booking::factory()->forTrip($this->trip)->create()->getKey(),
            'ticket_type_id' => $ticketType->getKey(),
        ]), range(1, 2));
        $this->boat = Boat::factory()->create(['program_id' => $program->getKey()]);
        $this->guide = Guide::factory()->create(['program_id' => $program->getKey()]);
    }

    #[DataProvider('secondDeviceUpToDate')]
    public function test_both_devices_end_up_on_one_departure_with_everyone_on_its_manifest(bool $isUpToDate): void
    {
        $tripId = $this->trip->getKey();
        $secondId = $isUpToDate ? $tripId : (string) Str::ulid();
        $first = [$this->creation($tripId), ...$this->boarding($this->tickets[0], $tripId), ...$this->start($tripId)];
        // The queue of the second device goes out in two batches.
        $creation = [$this->creation($secondId)];
        $rest = [...$this->boarding($this->tickets[1], $secondId), ...$this->start($secondId)];

        foreach ([$first, $creation, $rest, $creation, $rest, $first] as $crud) {
            $this->upload($crud)
                ->assertJsonPath('results.*.status', array_fill(0, count($crud), 'applied'))
                ->assertJsonPath('results.*.warnings', array_fill(0, count($crud), null));
        }

        $voyage = Voyage::query()->sole();
        $this->assertSame($tripId, $voyage->getKey());
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
        $this->assertEqualsCanonicalizing(
            [$this->tickets[0]->getKey(), $this->tickets[1]->getKey()],
            $voyage->passengers()->whereNotNull('check_in_id')->pluck('booking_ticket_id')->all(),
        );
        $this->assertSame([$this->boat->getKey()], $voyage->boats->modelKeys());
        $this->assertSame([$this->guide->getKey()], $voyage->guides->modelKeys());
    }

    /**
     * @return array<string, array{bool}>
     */
    public static function secondDeviceUpToDate(): array
    {
        return [
            'both up to date' => [true],
            'second one not updated yet' => [false],
        ];
    }

    public function test_guest_boarded_on_both_devices_is_on_the_manifest_of_one_departure_and_nothing_is_refused(): void
    {
        $secondId = (string) Str::ulid();
        $second = [$this->creation($secondId), ...$this->boarding($this->tickets[0], $secondId)];

        $this->upload([$this->creation(), ...$this->boarding($this->tickets[0])]);
        $this->upload($second)->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);
        $this->upload($second)->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);

        // One boarding for each device, on the same ticket.
        $this->assertSame(
            array_fill(0, 2, ['voyage_id' => $this->trip->getKey(), 'booking_ticket_id' => $this->tickets[0]->getKey()]),
            Passenger::query()->get(['voyage_id', 'booking_ticket_id'])->toArray(),
        );
        $this->assertSame($this->trip->getKey(), CheckIn::query()->sole()->voyage_id);
    }

    public function test_device_deleting_the_departure_it_created_leaves_the_one_of_the_other_device(): void
    {
        $secondId = (string) Str::ulid();
        $this->upload([$this->creation(), ...$this->boarding($this->tickets[0])]);

        $this->upload([$this->creation($secondId), $this->entry('DELETE', 'voyages', $secondId, [])])
            ->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertSame(1, Voyage::query()->sole()->passengers()->count());
    }

    public function test_device_undoing_its_own_departure_leaves_the_one_that_the_other_device_started(): void
    {
        $secondId = (string) Str::ulid();
        $this->upload([$this->creation(), ...$this->start()]);

        $this->upload([
            $this->creation($secondId),
            $this->entry('PATCH', 'voyages', $secondId, ['status' => 'underway', 'started_at' => '2026-07-01T13:50:00.000Z']),
            $this->entry('PATCH', 'voyages', $secondId, [
                'status' => 'ready',
                'started_at' => null,
                'undone_started_at' => '2026-07-01T13:50:00.000Z',
            ]),
        ])->assertJsonPath('results.*.status', ['applied', 'applied', 'rejected']);

        $voyage = Voyage::query()->sole();
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
        $this->assertTrue($voyage->started_at->equalTo('2026-07-01T14:00:00Z'));
    }

    public function test_cancelling_a_trip_without_knowing_someone_boarded_keeps_them_and_warns(): void
    {
        Notification::fake();
        $this->upload([$this->creation(), ...$this->boarding($this->tickets[0])]);
        $cancellation = [$this->creation(status: 'cancelled')];

        $first = $this->upload($cancellation);
        $replayed = $this->upload($cancellation);

        $first->assertJsonPath('results.0.status', 'applied')->assertJsonPath('results.0.warnings', [
            'Guests had boarded this departure from another device. They stay on its manifest: check where they are.',
        ]);
        $this->assertSame($first->json(), $replayed->json());
        $voyage = Voyage::query()->sole();
        $this->assertSame(VoyageStatus::Cancelled, $voyage->status);
        $this->assertSame(1, $voyage->passengers()->count());
        $this->assertSoftDeleted('bookings', ['id' => $this->tickets[1]->booking_id]);
    }

    public function test_restoring_a_trip_keeps_whoever_boarded_after_it_was_cancelled_without_a_departure(): void
    {
        Notification::fake();
        $this->upload([$this->creation(status: 'cancelled')]);
        $this->upload([$this->creation(), ...$this->boarding($this->tickets[0])])
            ->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);

        $this->upload([$this->entry('PATCH', 'voyages', $this->trip->getKey(), ['status' => 'ready'])])
            ->assertJsonPath('results.0.status', 'applied');

        $voyage = Voyage::query()->sole();
        $this->assertSame(VoyageStatus::Ready, $voyage->status);
        $this->assertSame(1, $voyage->passengers()->count());
        $this->assertNotSoftDeleted($this->tickets[1]->booking);
    }

    public function test_cancelling_a_trip_that_another_device_started_is_refused(): void
    {
        $this->upload([$this->creation(), ...$this->start()]);

        $this->upload([$this->creation(status: 'cancelled')])
            ->assertJsonPath('results.0.errors.voyage', ['This trip cannot be cancelled after departure.']);

        $this->assertSame(VoyageStatus::Underway, Voyage::query()->sole()->status);
        $this->assertNotSoftDeleted($this->tickets[0]->booking);
    }

    public function test_duplicates_already_in_the_database_stay_and_new_guests_join_the_one_on_the_water(): void
    {
        $ready = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
        $underway = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Underway, 'started_at' => now()]);
        $newId = (string) Str::ulid();

        $this->upload([
            $this->creation($ready->getKey()),
            ...$this->boarding($this->tickets[0], $ready->getKey()),
            $this->creation($newId),
            ...$this->boarding($this->tickets[1], $newId),
        ])->assertJsonPath('results.*.status', array_fill(0, 6, 'applied'));

        $this->assertDatabaseCount('voyages', 2);
        $this->assertSame([$this->tickets[0]->getKey()], $ready->passengers()->pluck('booking_ticket_id')->all());
        $this->assertSame([$this->tickets[1]->getKey()], $underway->passengers()->pluck('booking_ticket_id')->all());
    }

    public function test_departure_cannot_take_the_id_of_another_trip(): void
    {
        $otherTrip = Trip::factory()->create();

        $this->upload([$this->creation($otherTrip->getKey())])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseEmpty('voyages');
    }

    public function test_non_member_cannot_board_through_the_id_of_a_joined_departure(): void
    {
        $joinedId = (string) Str::ulid();
        $this->upload([$this->creation(), $this->creation($joinedId)]);

        $this->upload($this->boarding($this->tickets[0], $joinedId), User::factory()->create())
            ->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertDatabaseEmpty('passengers');
    }

    public function test_command_lists_the_trips_with_several_departures(): void
    {
        $this->artisan('voyages:duplicates')->expectsOutput('Every trip has at most one departure.')->assertSuccessful();
        $voyages = Voyage::factory()->count(2)->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
        // The same guest boarded twice, and one without a ticket.
        foreach ([$this->tickets[0], $this->tickets[0], null] as $ticket) {
            Passenger::factory()->forVoyage($voyages[0])->create([
                'booking_id' => $ticket?->booking_id,
                'booking_ticket_id' => $ticket?->getKey(),
            ]);
        }

        $this->artisan('voyages:duplicates')
            ->expectsOutputToContain("{$voyages[0]->getKey()} | ready  | 2 ")
            ->expectsOutputToContain("{$voyages[1]->getKey()} | ready  | 0 ")
            ->assertSuccessful();

        $this->assertDatabaseCount('voyages', 2);
    }

    /**
     * What a device sends when it creates the departure: to board the first guest, or to cancel the trip.
     *
     * @return array<string, mixed>
     */
    private function creation(?string $voyageId = null, string $status = 'ready'): array
    {
        return $this->entry('PUT', 'voyages', $voyageId ?? $this->trip->getKey(), [
            'program_id' => $this->trip->program_id,
            'trip_id' => $this->trip->getKey(),
            'water_route_id' => $this->trip->product->water_route_id,
            'status' => $status,
        ]);
    }

    /**
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function boarding(BookingTicket $ticket, ?string $voyageId = null): array
    {
        $voyageId ??= $this->trip->getKey();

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
     * @return array{array<string, mixed>, array<string, mixed>, array<string, mixed>}
     */
    private function start(?string $voyageId = null): array
    {
        $voyageId ??= $this->trip->getKey();

        return [
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), [
                'voyage_id' => $voyageId,
                'boat_id' => $this->boat->getKey(),
            ]),
            $this->entry('PUT', 'voyage_guide', (string) Str::ulid(), [
                'voyage_id' => $voyageId,
                'guide_id' => $this->guide->getKey(),
            ]),
            $this->entry('PATCH', 'voyages', $voyageId, [
                'status' => 'underway',
                'started_at' => '2026-07-01T14:00:00.000Z',
            ]),
        ];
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
