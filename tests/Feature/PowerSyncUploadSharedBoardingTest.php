<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Support\Trips\TripSeatOccupancy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Two devices offline board the same guest, A and B: the server keeps both boardings, which are one person.
 */
class PowerSyncUploadSharedBoardingTest extends TestCase
{
    use RefreshDatabase;

    private const string ARRIVED = 'This departure had already arrived. This guest was added to its manifest: check that they were on board.';

    private User $staff;

    private Trip $trip;

    private Voyage $voyage;

    private BookingTicket $ticket;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $program = Program::factory()->withOwner($this->staff)->create();
        $this->trip = Trip::factory()->withWaterRoute()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $this->trip->product->update(['capacity' => 1]);
        $this->voyage = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
        $this->ticket = BookingTicket::factory()->create([
            'booking_id' => Booking::factory()->forTrip($this->trip)->create()->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($program)->create()->getKey(),
        ]);
    }

    /**
     * @param  list<string>  $arrivals
     */
    #[DataProvider('ordersOfArrival')]
    public function test_a_guest_whose_boarding_one_device_cancels_stays_on_board_for_the_other(array $arrivals, string $nameOnB): void
    {
        $boardingOnA = $this->boarding('Marie Tremblay');
        $boardingOnB = $this->boarding($nameOnB);
        $batches = ['A' => $boardingOnA, 'B' => $boardingOnB, 'A cancels' => $this->removal($boardingOnA)];

        foreach ($arrivals as $arrival) {
            $this->uploadWithoutNotice($batches[$arrival]);
            $this->uploadWithoutNotice($batches[$arrival]);
        }
        $this->assertOnBoardOnceAs($boardingOnB);

        foreach ($arrivals as $arrival) {
            $this->uploadWithoutNotice($batches[$arrival]);
        }
        $this->assertOnBoardOnceAs($boardingOnB);
    }

    /**
     * @return iterable<string, array{list<string>, string}>
     */
    public static function ordersOfArrival(): iterable
    {
        foreach (['the same name' => 'Marie Tremblay', 'a corrected name' => 'Marie Roy'] as $label => $name) {
            yield "A, B, A cancels, {$label}" => [['A', 'B', 'A cancels'], $name];
            yield "A, A cancels, B, {$label}" => [['A', 'A cancels', 'B'], $name];
            yield "B, A, A cancels, {$label}" => [['B', 'A', 'A cancels'], $name];
        }
    }

    public function test_a_device_that_sees_both_boardings_takes_the_guest_off_for_good(): void
    {
        $boardingOnA = $this->boarding();
        $boardingOnB = $this->boarding();
        $this->uploadWithoutNotice($boardingOnA);
        $this->uploadWithoutNotice($boardingOnB);
        $this->assertSame(1, TripSeatOccupancy::forTrip($this->trip->getKey()));
        $removal = $this->removal($boardingOnA, $boardingOnB);

        foreach ([$removal, $boardingOnB, $boardingOnA, $removal] as $crud) {
            $this->uploadWithoutNotice($crud);

            $this->assertDatabaseEmpty('passengers');
            $this->assertDatabaseEmpty('check_ins');
        }
    }

    public function test_a_guest_on_board_at_the_arrival_is_not_added_late_by_a_second_boarding_and_cannot_leave_with_it(): void
    {
        $boardingOnA = $this->boarding();
        $boardingOnB = $this->boarding();
        $this->uploadWithoutNotice($boardingOnA);
        $this->arrive();

        $this->uploadWithoutNotice($boardingOnB);
        $this->travel(1)->minutes();
        $this->uploadWithoutNotice($boardingOnB);
        $this->uploadWithoutNotice($this->removal($boardingOnB));

        $this->assertOnBoardOnceAs($boardingOnA);
    }

    public function test_the_first_late_boarding_keeps_its_warning_when_it_is_sent_again_after_the_second(): void
    {
        $boardingOnA = $this->boarding();
        $this->arrive();

        $this->upload($boardingOnA)->assertJsonPath('results.*.warnings', [null, [self::ARRIVED]]);
        $this->travel(1)->minutes();
        $this->uploadWithoutNotice($this->boarding());

        $this->upload($boardingOnA)->assertJsonPath('results.*.warnings', [null, [self::ARRIVED]]);
    }

    private function arrive(): void
    {
        $this->travel(1)->minutes();
        $this->voyage->update(['status' => VoyageStatus::Completed, 'started_at' => now(), 'arrived_at' => now()]);
        $this->travel(1)->minutes();
    }

    /**
     * @param  array{array<string, mixed>, array<string, mixed>}  $boarding
     */
    private function assertOnBoardOnceAs(array $boarding): void
    {
        $passenger = Passenger::query()->sole();
        $this->assertSame($boarding[1]['id'], $passenger->getKey());
        $this->assertSame($boarding[1]['data']['name'], $passenger->name);
        $this->assertSame($this->ticket->getKey(), $passenger->booking_ticket_id);
        $this->assertSame(CheckIn::query()->sole()->getKey(), $passenger->check_in_id);
        $this->assertSame(1, TripSeatOccupancy::forTrip($this->trip->getKey()));
    }

    /**
     * What the control panel sends to board the guest: the check-in has the id of the booking on every device.
     *
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function boarding(string $name = 'Marie Tremblay'): array
    {
        return [
            $this->entry('PUT', 'check_ins', $this->ticket->booking_id, [
                'booking_id' => $this->ticket->booking_id,
                'voyage_id' => $this->voyage->getKey(),
            ]),
            $this->entry('PUT', 'passengers', (string) Str::ulid(), [
                'voyage_id' => $this->voyage->getKey(),
                'name' => $name,
                'booking_id' => $this->ticket->booking_id,
                'booking_ticket_id' => $this->ticket->getKey(),
                'check_in_id' => $this->ticket->booking_id,
            ]),
        ];
    }

    /**
     * What it sends to take the guest off: the boardings that the device sees, then the check-in.
     *
     * @param  array{array<string, mixed>, array<string, mixed>}  ...$boardings
     * @return list<array<string, mixed>>
     */
    private function removal(array ...$boardings): array
    {
        return [
            ...array_map(fn (array $boarding): array => $this->entry('DELETE', 'passengers', $boarding[1]['id']), array_values($boardings)),
            $this->entry('DELETE', 'check_ins', $this->ticket->booking_id),
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, array $data = []): array
    {
        return ['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data];
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud): TestResponse
    {
        return $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['crud' => $crud])
            ->assertOk()
            ->assertJsonCount(count($crud), 'results');
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function uploadWithoutNotice(array $crud): void
    {
        $this->upload($crud)
            ->assertJsonPath('results.*.status', array_fill(0, count($crud), 'applied'))
            ->assertJsonPath('results.*.warnings', array_fill(0, count($crud), null));
    }
}
