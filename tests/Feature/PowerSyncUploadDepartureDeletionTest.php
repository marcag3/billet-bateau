<?php

namespace Tests\Feature;

use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CheckIn;
use App\Models\Guide;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Staff delete a departure on a device that may not know who boarded on it from another one. The deletion says which
 * boardings they saw: the others stay, and the departure with them.
 */
class PowerSyncUploadDepartureDeletionTest extends TestCase
{
    use RefreshDatabase;

    private const string KEPT = 'Guests had boarded this departure from another device. It is not deleted, and they stay on its manifest. If nobody is on board, delete it again.';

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

    #[DataProvider('guestsWithOrWithoutABooking')]
    public function test_a_guest_boarded_from_another_device_stays_with_the_departure_that_looked_empty(bool $hasBooking): void
    {
        $boarding = $hasBooking ? $this->boarding($this->tickets[0]) : [$this->walkIn()];
        $this->uploadWithoutNotice([$this->creation(), ...$this->crew()], $boarding);

        foreach (range(1, 2) as $_) {
            $this->assertKeptWithWarning($this->deletion([]));

            $this->assertOnBoard(end($boarding)['id']);
            $voyage = Voyage::query()->sole();
            $this->assertSame(VoyageStatus::Ready, $voyage->status);
            $this->assertSame([$this->boat->getKey()], $voyage->boats->modelKeys());
            $this->assertSame([$this->guide->getKey()], $voyage->guides->modelKeys());
            $this->assertDatabaseCount('check_ins', $hasBooking ? 1 : 0);
        }
    }

    /**
     * @return array<string, array{bool}>
     */
    public static function guestsWithOrWithoutABooking(): array
    {
        return ['with a booking' => [true], 'without a booking' => [false]];
    }

    public function test_a_deletion_sent_again_leaves_the_guest_of_the_departure_created_since(): void
    {
        $seen = $this->boarding($this->tickets[0]);
        $deletion = $this->deletion([$seen[1]['id']]);
        $this->uploadWithoutNotice([$this->creation(), ...$seen], [$deletion]);
        $this->assertDatabaseEmpty('voyages');
        $boarding = $this->boarding($this->tickets[1]);
        $this->uploadWithoutNotice([$this->creation(), ...$boarding]);

        $this->assertKeptWithWarning($deletion);

        $this->assertOnBoard($boarding[1]['id']);
    }

    public function test_guests_that_staff_saw_leave_with_the_departure(): void
    {
        $first = $this->boarding($this->tickets[0]);
        $second = $this->walkIn();
        $this->uploadWithoutNotice([$this->creation(), ...$this->crew(), ...$first, $second]);

        $this->uploadWithoutNotice([$this->deletion([$first[1]['id'], $second['id']])]);

        foreach (['voyages', 'passengers', 'check_ins', 'voyage_boat', 'voyage_guide'] as $table) {
            $this->assertDatabaseEmpty($table);
        }
    }

    public function test_only_the_guests_that_staff_saw_leave_when_the_departure_stays(): void
    {
        $seen = $this->boarding($this->tickets[0]);
        $unseen = $this->boarding($this->tickets[1]);
        $this->uploadWithoutNotice([$this->creation(), ...$seen], $unseen);

        $this->assertKeptWithWarning($this->deletion([$seen[1]['id']]));

        $this->assertOnBoard($unseen[1]['id']);
        $this->assertSame($this->tickets[1]->booking_id, CheckIn::query()->sole()->booking_id);
    }

    public function test_a_guest_boarded_by_both_devices_stays_for_the_other_one(): void
    {
        $seen = $this->boarding($this->tickets[0]);
        $unseen = $this->boarding($this->tickets[0]);
        $this->uploadWithoutNotice([$this->creation(), ...$seen], $unseen);

        $this->assertKeptWithWarning($this->deletion([$seen[1]['id']]));

        $this->assertOnBoard($unseen[1]['id']);
        $this->assertSame($this->tickets[0]->booking_id, CheckIn::query()->sole()->booking_id);
    }

    public function test_a_guest_taken_off_since_does_not_keep_the_departure(): void
    {
        $boarding = $this->boarding($this->tickets[0]);
        $this->uploadWithoutNotice(
            [$this->creation(), ...$boarding],
            [$this->entry('DELETE', 'passengers', $boarding[1]['id'])],
            [$this->deletion([])],
        );

        $this->assertDatabaseEmpty('voyages');
    }

    public function test_a_departure_that_left_meanwhile_keeps_everyone(): void
    {
        $seen = $this->boarding($this->tickets[0]);
        $this->uploadWithoutNotice([$this->creation(), ...$this->crew(), ...$seen], [
            $this->walkIn(),
            $this->entry('PATCH', 'voyages', $this->trip->getKey(), ['status' => 'underway', 'started_at' => '2026-07-01T14:00:00.000Z']),
        ]);

        $this->upload([$this->deletion([$seen[1]['id']])])
            ->assertJsonPath('results.0.errors.voyage', ['This departure cannot be deleted while underway or completed.']);

        $this->assertDatabaseCount('passengers', 2);
    }

    #[DataProvider('idsOfTheSecondDeparture')]
    public function test_a_device_that_deletes_the_departure_it_created_takes_only_its_guests_off_the_shared_one(bool $hasIdOfTrip, bool $isGuestOnBoard): void
    {
        $ownId = $hasIdOfTrip ? $this->trip->getKey() : (string) Str::ulid();
        $own = $this->boarding($this->tickets[0], $ownId);
        $other = $isGuestOnBoard ? $this->boarding($this->tickets[1]) : [];
        $crud = [$this->creation($ownId), ...$own, $this->deletion([$own[1]['id']], $ownId)];
        $this->uploadWithoutNotice([$this->creation(), ...$this->crew(), ...$other]);

        foreach (range(1, 2) as $_) {
            $this->upload($crud)
                ->assertJsonPath('results.*.status', array_fill(0, 4, 'applied'))
                ->assertJsonPath('results.3.warnings', $isGuestOnBoard ? [self::KEPT] : null);

            $this->assertOnBoard(...array_column(array_slice($other, 1), 'id'));
            $this->assertDatabaseCount('check_ins', $isGuestOnBoard ? 1 : 0);
            $this->assertSame([$this->boat->getKey()], Voyage::query()->sole()->boats->modelKeys());
        }
    }

    /**
     * @return array<string, array{bool, bool}>
     */
    public static function idsOfTheSecondDeparture(): array
    {
        return [
            'id of the trip, guest of the other device' => [true, true],
            'id of the trip, nobody else' => [true, false],
            'id of its own, guest of the other device' => [false, true],
            'id of its own, nobody else' => [false, false],
        ];
    }

    public function test_a_departure_deleted_then_created_again_on_one_device_says_nothing_when_it_is_sent_again(): void
    {
        $old = $this->boarding($this->tickets[0]);
        $new = $this->boarding($this->tickets[0]);
        $crud = [$this->creation(), ...$old, $this->deletion([$old[1]['id']]), $this->creation(), ...$new];

        foreach ([$crud, $crud, array_slice($crud, 3)] as $sent) {
            $this->uploadWithoutNotice($sent);

            $this->assertOnBoard($new[1]['id']);
        }
    }

    public function test_a_deletion_queued_before_the_app_said_who_it_saw_still_takes_everyone(): void
    {
        $this->uploadWithoutNotice([$this->creation(), ...$this->boarding($this->tickets[0])]);

        $this->uploadWithoutNotice([['op' => 'DELETE', 'type' => 'voyages', 'id' => $this->trip->getKey()]]);

        $this->assertDatabaseEmpty('voyages');
        $this->assertDatabaseEmpty('passengers');
    }

    public function test_someone_who_does_not_manage_the_program_takes_nobody_off(): void
    {
        $boarding = $this->boarding($this->tickets[0]);
        $this->uploadWithoutNotice([$this->creation(), ...$boarding, $this->walkIn()]);
        $this->staff = User::factory()->create();

        $this->upload([$this->deletion([$boarding[1]['id']])])
            ->assertJsonPath('results.0.errors.authorization', ['This action is unauthorized.']);

        $this->assertDatabaseCount('passengers', 2);
    }

    #[DataProvider('invalidLists')]
    public function test_an_invalid_list_of_guests_is_refused(mixed $seen): void
    {
        $this->uploadWithoutNotice([$this->creation()]);

        $this->upload([$this->entry('DELETE', 'voyages', $this->trip->getKey(), ['seen_passenger_ids' => $seen])])
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseCount('voyages', 1);
    }

    /**
     * @return array<string, array{mixed}>
     */
    public static function invalidLists(): array
    {
        return ['text' => ['01ARZ3NDEKTSV4RRFFQ69G5FAV'], 'not ids' => [['x']], 'nested' => [[['01ARZ3NDEKTSV4RRFFQ69G5FAV']]]];
    }

    /**
     * @param  array<string, mixed>  $deletion
     */
    private function assertKeptWithWarning(array $deletion): void
    {
        $this->upload([$deletion])
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.0.warnings', [self::KEPT]);
    }

    private function assertOnBoard(string ...$passengerIds): void
    {
        $this->assertEqualsCanonicalizing($passengerIds, Voyage::query()->sole()->passengers()->pluck('id')->all());
        $this->assertDatabaseCount('passengers', count($passengerIds));
    }

    /**
     * @param  list<string>  $seen
     * @return array<string, mixed>
     */
    private function deletion(array $seen, ?string $voyageId = null): array
    {
        return $this->entry('DELETE', 'voyages', $voyageId ?? $this->trip->getKey(), ['seen_passenger_ids' => $seen]);
    }

    /**
     * @return array<string, mixed>
     */
    private function creation(?string $voyageId = null): array
    {
        return $this->entry('PUT', 'voyages', $voyageId ?? $this->trip->getKey(), [
            'program_id' => $this->trip->program_id,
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
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function boarding(BookingTicket $ticket, ?string $voyageId = null): array
    {
        $voyageId ??= $this->trip->getKey();

        return [
            $this->entry('PUT', 'check_ins', $ticket->booking_id, ['booking_id' => $ticket->booking_id, 'voyage_id' => $voyageId]),
            $this->entry('PUT', 'passengers', (string) Str::ulid(), [
                'voyage_id' => $voyageId,
                'name' => 'Marie Tremblay',
                'booking_id' => $ticket->booking_id,
                'booking_ticket_id' => $ticket->getKey(),
                'check_in_id' => $ticket->booking_id,
            ]),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function walkIn(): array
    {
        return $this->entry('PUT', 'passengers', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'name' => 'Luc Roy']);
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
     * @param  list<array<string, mixed>>  ...$batches
     */
    private function uploadWithoutNotice(array ...$batches): void
    {
        foreach ($batches as $crud) {
            $this->upload($crud)
                ->assertJsonPath('results.*.errors', array_fill(0, count($crud), null))
                ->assertJsonPath('results.*.status', array_fill(0, count($crud), 'applied'))
                ->assertJsonPath('results.*.warnings', array_fill(0, count($crud), null));
        }
    }
}
