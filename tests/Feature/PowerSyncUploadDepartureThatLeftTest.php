<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Guide;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

/**
 * A boat left while its device was offline, and another device removed what the departure needs meanwhile. The departure
 * is a fact: the server keeps it with whoever boarded, and tells staff what is missing. A plan is still refused.
 */
class PowerSyncUploadDepartureThatLeftTest extends TestCase
{
    use NumbersUploads;
    use RefreshDatabase;

    private const string ROUTE_GONE = 'The route of this voyage was deleted. The voyage is saved with the route “New route”: correct it if needed.';

    private const string TRIP_GONE = 'The trip of this voyage was deleted. The voyage is saved without it.';

    private const string BOAT_GONE = 'A boat chosen for this voyage no longer exists. The voyage is saved without it.';

    private const string GUIDE_GONE = 'A guide chosen for this voyage no longer exists. The voyage is saved without them.';

    private const string NO_BOAT = 'This voyage left without a boat on record. Add its boat on the page of the voyage.';

    private const string CAME_BACK = 'This voyage had been deleted on another device. It is back, because its boat left: check its route, its boats and its guides.';

    private User $staff;

    private Program $program;

    private Trip $trip;

    private Boat $boat;

    private Guide $guide;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        $this->trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addHour()]);
        $this->trip->product->update(['capacity' => 10]);
        $this->boat = Boat::factory()->create(['program_id' => $this->program->getKey()]);
        $this->guide = Guide::factory()->create(['program_id' => $this->program->getKey()]);
    }

    /**
     * @param  bool  $isOnProduct  Whether the product has another route now, or none: any route of the program then does.
     */
    #[TestWith([true])]
    #[TestWith([false])]
    public function test_a_departure_whose_route_was_deleted_is_kept_on_another_one(bool $isOnProduct): void
    {
        $crud = [$this->creation(), $this->boarding(), ...$this->crew(), $this->start()];
        $route = $this->deleteRoute($isOnProduct);

        $this->assertApplied($this->upload($crud), [0 => [self::ROUTE_GONE]]);

        $voyage = $this->assertLeftWithItsGuest();
        $this->assertSame($route->getKey(), $voyage->water_route_id);
        $this->assertSame([$this->boat->getKey()], $voyage->boats->modelKeys());
    }

    public function test_a_departure_that_takes_a_deleted_route_as_it_leaves_is_kept(): void
    {
        $gone = WaterRoute::factory()->create(['program_id' => $this->program->getKey()]);
        $this->upload([$this->creation(), ...$this->crew()])->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);
        $change = $this->voyagePatch(['water_route_id' => $gone->getKey(), 'status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z']);
        $gone->delete();
        $this->trip->product->waterRoute->update(['name' => 'New route']);

        $this->assertApplied($this->upload([$change]), [0 => [self::ROUTE_GONE]]);

        $this->assertSame($this->trip->product->water_route_id, Voyage::query()->sole()->water_route_id);
    }

    public function test_a_plan_whose_route_was_deleted_is_refused_but_keeps_whoever_boarded(): void
    {
        $crud = [$this->creation(), ...$this->crew()];
        $route = $this->deleteRoute();
        $this->upload($crud)->assertJsonPath('results.*.status', ['rejected', 'rejected', 'rejected']);
        $this->assertSame(0, Voyage::query()->count());

        $this->assertApplied($this->upload([$this->boarding()]), []);

        $voyage = Passenger::query()->sole()->voyage;
        $this->assertSame([VoyageStatus::Ready, $route->getKey()], [$voyage->status, $voyage->water_route_id]);
    }

    public function test_a_departure_whose_only_boat_was_taken_off_is_kept_and_takes_a_boat_on_the_water(): void
    {
        [$boat, $guide] = $this->crew();
        $this->upload([$this->creation(), $boat, $guide, $this->boarding()])->assertJsonPath('results.*.status', array_fill(0, 4, 'applied'));
        $this->upload([$this->entry('DELETE', 'voyage_boat', $boat['id'])])->assertJsonPath('results.0.status', 'applied');

        $this->assertApplied($this->upload([$this->start()]), [0 => [self::NO_BOAT]]);
        $this->assertLeftWithItsGuest();

        $this->assertApplied($this->upload([$this->crew()[0]]), []);
        $this->assertSame([$this->boat->getKey()], Voyage::query()->sole()->boats->modelKeys());
    }

    public function test_a_boat_or_a_guide_that_no_longer_exists_is_left_out_of_a_departure(): void
    {
        $crud = [$this->creation(), ...$this->crew(), $this->boarding(), $this->start()];
        $this->boat->delete();
        $this->guide->delete();

        $this->assertApplied($this->upload($crud), [1 => [self::BOAT_GONE], 2 => [self::GUIDE_GONE], 4 => [self::NO_BOAT]]);

        $this->assertLeftWithItsGuest();
    }

    public function test_a_plan_with_a_boat_that_no_longer_exists_is_refused(): void
    {
        $crud = [$this->creation(), $this->crew()[0]];
        $this->boat->delete();

        $this->upload($crud)->assertJsonPath('results.*.status', ['applied', 'rejected']);
    }

    public function test_a_boat_made_offline_is_saved_without_its_deleted_type_and_leaves(): void
    {
        $type = BoatType::factory()->create(['program_id' => $this->program->getKey()]);
        $boatId = (string) Str::ulid();
        $data = ['program_id' => $this->program->getKey(), 'name' => 'Rabaska', 'capacity' => 10, 'boat_type_id' => $type->getKey()];
        $crud = [
            $this->entry('PUT', 'boats', $boatId, $data),
            $this->creation(),
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'boat_id' => $boatId]),
            $this->start(),
            $this->entry('PATCH', 'boats', $this->boat->getKey(), ['boat_type_id' => $type->getKey(), 'name' => 'Canoe']),
        ];
        $type->delete();
        $warning = ['The type of this boat was deleted. The boat is saved without a type: choose another one.'];

        $this->assertApplied($this->upload($crud), [0 => $warning, 4 => $warning]);

        $this->assertSame([$boatId], Voyage::query()->sole()->boats->modelKeys());
        $this->assertDatabaseHas('boats', ['id' => $boatId, 'boat_type_id' => null]);
        $this->assertDatabaseHas('boats', ['id' => $this->boat->getKey(), 'name' => 'Canoe', 'boat_type_id' => null]);
    }

    /**
     * @param  bool  $isRouteGone  Then nothing tells which product the departure was for.
     */
    #[TestWith([false])]
    #[TestWith([true])]
    public function test_a_departure_whose_trip_was_deleted_is_kept_without_it(bool $isRouteGone): void
    {
        $crud = [$this->creation(), ...$this->crew(), $this->boarding(), $this->start(), $this->arrival()];
        $this->trip->delete();

        if ($isRouteGone) {
            $this->deleteRoute();
        }

        $this->assertApplied($this->upload($crud), [0 => [self::TRIP_GONE, ...($isRouteGone ? [self::ROUTE_GONE] : [])]]);

        $voyage = Voyage::query()->sole();
        $this->assertSame([VoyageStatus::Completed, null], [$voyage->status, $voyage->trip_id]);
        $this->assertSame([$this->boat->getKey()], $voyage->boats->modelKeys());
        $this->assertSame('Marie Tremblay', $voyage->passengers->sole()->name);
    }

    /**
     * The sale and the boarding are one action, refused with the trip of the sale.
     */
    public function test_a_guest_sold_a_ticket_on_a_deleted_trip_stays_on_the_departure_that_left(): void
    {
        $bookingId = (string) Str::ulid();
        $sale = [
            $this->entry('PUT', 'bookings', $bookingId, ['trip_id' => $this->trip->getKey(), 'program_id' => $this->program->getKey(), 'contact_name' => 'Marie']),
            $this->entry('PUT', 'booking_tickets', (string) Str::ulid(), [
                'booking_id' => $bookingId, 'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
            ]),
            $this->creation(),
            [...$this->boarding(), 'data' => ['voyage_id' => $this->trip->getKey(), 'name' => 'Marie Tremblay', 'booking_id' => $bookingId]],
        ];
        $departure = [...$this->crew(), $this->start()];
        $this->trip->delete();

        $response = $this->upload([...$this->together(1, $sale), ...$this->together(2, $departure)]);

        $response->assertJsonPath('results.*.status', ['rejected', 'rejected', 'rejected', 'applied', 'applied', 'applied', 'applied']);
        $this->assertContains(self::TRIP_GONE, $response->json('results.0.errors.on_board'));
        $this->assertNull($this->assertLeftWithItsGuest()->trip_id);
    }

    /**
     * The start alone arrives after the departure was deleted, with its trip or its route.
     */
    #[TestWith([null])]
    #[TestWith(['trip'])]
    #[TestWith(['route'])]
    public function test_a_start_brings_back_the_departure_deleted_before_it_arrived(?string $alsoDeleted): void
    {
        $this->upload([$this->creation(), ...$this->crew()])->assertJsonPath('results.*.status', ['applied', 'applied', 'applied']);
        $this->upload([$this->entry('DELETE', 'voyages', $this->trip->getKey(), ['seen_passenger_ids' => []])])->assertJsonPath('results.0.status', 'applied');
        if ($alsoDeleted === 'trip') {
            $this->upload([$this->entry('DELETE', 'trips', $this->trip->getKey())])->assertJsonPath('results.0.status', 'applied');
        } elseif ($alsoDeleted === 'route') {
            $this->deleteRoute();
        }

        $this->assertApplied($this->upload([$this->start()]), [0 => [self::CAME_BACK]]);

        $voyage = Voyage::query()->sole();
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
        $this->assertSame([$this->boat->getKey()], $voyage->boats->modelKeys());
        $this->assertSame([$this->guide->getKey()], $voyage->guides->modelKeys());
        $this->assertSame($alsoDeleted === 'trip' ? null : $this->trip->getKey(), $voyage->trip_id);
    }

    public function test_someone_of_another_program_learns_nothing_and_changes_nothing(): void
    {
        $crud = [$this->creation(), ...$this->crew(), $this->boarding(), $this->start()];
        $this->deleteRoute();
        $this->trip->delete();
        $this->staff = User::factory()->create();
        Program::factory()->withOwner($this->staff)->create();

        $response = $this->upload($crud)->assertJsonPath('results.*.status', array_fill(0, 5, 'rejected'));

        $this->assertStringNotContainsString('New route', (string) $response->getContent());
        $this->assertDatabaseEmpty('voyages');
        $this->assertDatabaseEmpty('passengers');
    }

    /**
     * @param  array<int, list<string>>  $warnings  By position. None for the others.
     */
    private function assertApplied(TestResponse $response, array $warnings): void
    {
        $count = count($response->json('results'));

        $response->assertJsonPath('results.*.errors', array_fill(0, $count, null))
            ->assertJsonPath('results.*.warnings', array_map(static fn (int $position): ?array => $warnings[$position] ?? null, range(0, $count - 1)));
    }

    private function assertLeftWithItsGuest(): Voyage
    {
        $voyage = Voyage::query()->sole();
        $this->assertSame(VoyageStatus::Underway, $voyage->status);
        $this->assertSame('2026-07-01 14:00:00', $voyage->started_at->utc()->toDateTimeString());
        $this->assertSame('Marie Tremblay', $voyage->passengers->sole()->name);

        return $voyage;
    }

    /**
     * Another device gives the product another route, or none, then deletes the old one.
     */
    private function deleteRoute(bool $isOnProduct = true): WaterRoute
    {
        $old = $this->trip->product->water_route_id;
        $new = WaterRoute::factory()->create(['program_id' => $this->program->getKey(), 'name' => 'New route']);
        $this->trip->product->update(['water_route_id' => $isOnProduct ? $new->getKey() : null]);
        $this->upload([$this->entry('DELETE', 'water_routes', $old)])->assertJsonPath('results.0.status', 'applied');

        return $new;
    }

    /**
     * @return array<string, mixed>
     */
    private function creation(): array
    {
        return $this->entry('PUT', 'voyages', $this->trip->getKey(), [
            'program_id' => $this->program->getKey(),
            'trip_id' => $this->trip->getKey(),
            'water_route_id' => $this->trip->product->water_route_id,
            'status' => 'ready',
            'creation_id' => (string) Str::ulid(),
        ]);
    }

    /**
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function crew(): array
    {
        return [
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'boat_id' => $this->boat->getKey()]),
            $this->entry('PUT', 'voyage_guide', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'guide_id' => $this->guide->getKey()]),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function boarding(): array
    {
        return $this->entry('PUT', 'passengers', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'name' => 'Marie Tremblay']);
    }

    /**
     * @return array<string, mixed>
     */
    private function start(): array
    {
        return $this->voyagePatch(['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z']);
    }

    /**
     * @return array<string, mixed>
     */
    private function arrival(): array
    {
        return $this->voyagePatch(['status' => 'completed', 'arrived_at' => '2026-07-01T15:00:00.000Z']);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function voyagePatch(array $data): array
    {
        return $this->entry('PATCH', 'voyages', $this->trip->getKey(), $data);
    }

    /**
     * @param  list<array<string, mixed>>  $entries
     * @return list<array<string, mixed>>
     */
    private function together(int $transactionId, array $entries): array
    {
        return array_map(static fn (array $entry): array => [...$entry, 'tx_id' => $transactionId], $entries);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, array $data = []): array
    {
        return $this->numbered(['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud): TestResponse
    {
        return $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['client_id' => self::CLIENT_ID, 'crud' => $crud])
            ->assertOk()
            ->assertJsonCount(count($crud), 'results');
    }
}
