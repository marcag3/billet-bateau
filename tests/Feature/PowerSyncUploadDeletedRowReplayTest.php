<?php

namespace Tests\Feature;

use App\Actions\ReduceCustomerBookingAction;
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
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * A device whose upload got no answer sends it again, after another device deleted the rows or boarded the guest again.
 */
class PowerSyncUploadDeletedRowReplayTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Trip $trip;

    private TicketType $ticketType;

    private Voyage $voyage;

    private Booking $booking;

    private BookingTicket $ticket;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $program = Program::factory()->withOwner($this->staff)->create(['is_active' => true]);
        $this->trip = Trip::factory()->withWaterRoute()->forProgram($program)->create([
            'scheduled_departure_at' => now()->addWeek(),
        ]);
        $this->trip->product->update(['capacity' => 10]);
        $this->ticketType = TicketType::factory()->forProgram($program)->create(['min_per_purchase' => 0]);
        $this->voyage = Voyage::factory()->forTrip($this->trip)->create(['status' => VoyageStatus::Ready]);
        $this->booking = Booking::factory()->forTrip($this->trip)->create();
        $this->ticket = $this->ticket();
    }

    /**
     * @param  list<string>  $deletedTypes
     */
    #[DataProvider('deletions')]
    public function test_a_row_deleted_on_another_device_stays_deleted_when_its_creation_is_sent_again(array $deletedTypes): void
    {
        $ticketId = (string) Str::ulid();
        $crud = [
            $this->ticketCreation($ticketId),
            ...$this->boarding($ticketId),
        ];
        $deletions = array_values(array_filter(
            $this->deletionsOf($crud),
            static fn (array $entry): bool => in_array($entry['type'], $deletedTypes, true),
        ));
        $this->uploadWithoutNotice($crud);
        $this->uploadWithoutNotice($deletions);
        Notification::fake();

        $this->uploadWithoutNotice($crud);

        foreach ($crud as ['type' => $type, 'id' => $id]) {
            in_array($type, $deletedTypes, true)
                ? $this->assertDatabaseMissing($type, ['id' => $id])
                : $this->assertDatabaseHas($type, ['id' => $id]);
        }
        Notification::assertNothingSent();
    }

    /**
     * @return array<string, array{list<string>}>
     */
    public static function deletions(): array
    {
        return [
            'passenger and check-in' => [['passengers', 'check_ins']],
            'passenger, check-in and ticket' => [['passengers', 'check_ins', 'booking_tickets']],
        ];
    }

    public function test_a_guest_boarded_again_after_a_cancelled_boarding_is_on_the_manifest_once_with_their_check_in(): void
    {
        $first = $this->boarding($this->ticket->getKey());
        $second = $this->boarding($this->ticket->getKey());
        $this->uploadWithoutNotice($first);
        $this->uploadWithoutNotice($this->deletionsOf($first));

        foreach ([$second, $first, $second] as $crud) {
            $this->uploadWithoutNotice($crud);

            $this->assertBoardedOnceAs($second[1]['id']);
        }
    }

    public function test_a_boarding_undone_then_done_again_in_one_batch_gives_the_same_result_when_sent_again(): void
    {
        $first = $this->boarding($this->ticket->getKey());
        $second = $this->boarding($this->ticket->getKey());
        $crud = [...$first, ...$this->deletionsOf($first), ...$second];

        foreach (range(1, 2) as $_) {
            $this->uploadWithoutNotice($crud);

            $this->assertBoardedOnceAs($second[1]['id']);
        }
    }

    public function test_a_boarding_undone_in_the_same_batch_stays_undone_when_sent_again(): void
    {
        $boarding = $this->boarding($this->ticket->getKey());
        $crud = [...$boarding, ...$this->deletionsOf($boarding)];

        foreach (range(1, 2) as $_) {
            $this->uploadWithoutNotice($crud);

            $this->assertDatabaseEmpty('passengers');
            $this->assertDatabaseEmpty('check_ins');
        }
    }

    public function test_a_cancelled_boarding_sent_again_leaves_the_guest_boarded_by_another_device_with_their_check_in(): void
    {
        $first = $this->boarding($this->ticket->getKey());
        $second = $this->boarding($this->ticket->getKey());
        $cancelledBoarding = [...$first, ...$this->deletionsOf($first)];
        $this->uploadWithoutNotice($cancelledBoarding);
        $this->uploadWithoutNotice($second);

        foreach (range(1, 3) as $_) {
            $this->uploadWithoutNotice($cancelledBoarding);

            $this->assertBoardedOnceAs($second[1]['id']);
        }
    }

    public function test_a_cancelled_boarding_sent_between_a_check_in_and_its_passenger_leaves_the_guest_with_their_check_in(): void
    {
        $first = $this->boarding($this->ticket->getKey());
        [$checkIn, $passenger] = $this->boarding($this->ticket->getKey());
        $this->uploadWithoutNotice($first);

        $this->uploadWithoutNotice([$checkIn]);
        $this->uploadWithoutNotice($this->deletionsOf($first));
        $this->uploadWithoutNotice([$passenger]);

        $this->assertBoardedOnceAs($passenger['id']);
    }

    #[DataProvider('linksToTheCheckIn')]
    public function test_a_boarding_cancelled_offline_leaves_the_check_in_to_the_rest_of_the_group(bool $isLinked): void
    {
        $cancelled = $this->boarding($this->ticket->getKey());
        $rest = $this->boarding($this->ticket()->getKey());
        $this->uploadWithoutNotice([...$cancelled, ...$rest]);
        if (! $isLinked) {
            Passenger::query()->whereKey($rest[1]['id'])->update(['check_in_id' => null]);
        }

        foreach ([$this->deletionsOf($cancelled), $cancelled] as $crud) {
            $this->uploadWithoutNotice($crud);

            $this->assertSame($rest[1]['id'], Passenger::query()->sole()->getKey());
            $this->assertSame($this->booking->getKey(), CheckIn::query()->sole()->getKey());
        }
    }

    /**
     * @return array<string, array{bool}>
     */
    public static function linksToTheCheckIn(): array
    {
        return ['with the check-in' => [true], 'with the booking only' => [false]];
    }

    public function test_the_check_in_leaves_with_the_last_guest_when_two_devices_offline_each_cancel_a_boarding(): void
    {
        $first = $this->boarding($this->ticket->getKey());
        [, $second] = $this->boarding($this->ticket()->getKey());
        $this->uploadWithoutNotice([...$first, $second]);

        // This device did not know of the second guest, the next one still sees the first.
        $this->uploadWithoutNotice($this->deletionsOf($first));
        $this->uploadWithoutNotice($this->deletionsOf([$second]));

        $this->assertDatabaseEmpty('passengers');
        $this->assertDatabaseEmpty('check_ins');
    }

    public function test_a_guest_boarded_offline_is_accepted_late_after_the_boarding_of_their_group_was_cancelled(): void
    {
        $boarding = $this->boarding($this->ticket->getKey());
        $this->uploadWithoutNotice($boarding);
        $this->uploadWithoutNotice($this->deletionsOf($boarding));
        $late = $this->boarding($this->ticket()->getKey());

        $this->travel(2)->months();
        $this->uploadWithoutNotice($late);

        $this->assertBoardedOnceAs($late[1]['id']);
    }

    public function test_an_old_check_in_with_an_id_of_its_own_is_ignored_once_the_guest_was_boarded_again(): void
    {
        $old = $this->boarding($this->ticket->getKey(), checkInId: (string) Str::ulid());
        $new = $this->boarding($this->ticket->getKey());
        $this->uploadWithoutNotice($old);
        $this->uploadWithoutNotice($this->deletionsOf($old));
        $this->uploadWithoutNotice($new);

        $this->uploadWithoutNotice($old);

        $this->assertBoardedOnceAs($new[1]['id']);
    }

    public function test_passengers_of_a_deleted_departure_do_not_come_back_with_it(): void
    {
        $voyage = $this->entry('PUT', 'voyages', $this->voyage->getKey(), [
            'program_id' => $this->trip->program_id,
            'trip_id' => $this->trip->getKey(),
            'water_route_id' => $this->trip->product->water_route_id,
            'status' => 'ready',
        ]);
        $crud = [$voyage, ...$this->boarding($this->ticket->getKey())];
        $this->uploadWithoutNotice($crud);
        $this->uploadWithoutNotice([$this->entry('DELETE', 'voyages', $this->voyage->getKey())]);
        $this->assertDatabaseEmpty('passengers');

        $this->uploadWithoutNotice($crud);

        $this->assertDatabaseEmpty('passengers');
        $this->assertDatabaseEmpty('check_ins');
    }

    /**
     * @param  'full'|'cancelled'  $state
     */
    #[DataProvider('statesThatRefuseATicket')]
    public function test_a_ticket_that_its_guest_removed_online_is_ignored_even_when_a_new_one_would_be_refused(string $state): void
    {
        $creation = $this->ticketCreation((string) Str::ulid());
        $this->uploadWithoutNotice([$creation]);
        $this->voyage->update(['status' => VoyageStatus::Draft]);
        app(ReduceCustomerBookingAction::class)->handle($this->booking, [$this->ticketType->getKey() => 1]);
        $this->assertDatabaseMissing('booking_tickets', ['id' => $creation['id']]);
        $state === 'full' ? $this->trip->product->update(['capacity' => 1]) : $this->booking->delete();
        $this->upload([$this->ticketCreation((string) Str::ulid())])->assertJsonPath('results.0.status', 'rejected');
        Notification::fake();

        $this->uploadWithoutNotice([$creation]);

        $this->assertSame($this->ticket->getKey(), BookingTicket::query()->sole()->getKey());
        Notification::assertNothingSent();
    }

    /**
     * @return array<string, array{string}>
     */
    public static function statesThatRefuseATicket(): array
    {
        return ['full trip' => ['full'], 'cancelled booking' => ['cancelled']];
    }

    public function test_a_deleted_ticket_is_ignored_even_when_its_type_was_deleted_too(): void
    {
        $creation = $this->ticketCreation((string) Str::ulid());
        $this->uploadWithoutNotice([$creation]);
        $this->uploadWithoutNotice($this->deletionsOf([$creation]));
        $this->ticket->delete();
        $this->uploadWithoutNotice([$this->entry('DELETE', 'ticket_types', $this->ticketType->getKey())]);
        $this->upload([$this->ticketCreation((string) Str::ulid())])->assertJsonPath('results.0.status', 'rejected');

        $this->uploadWithoutNotice([$creation]);

        $this->assertDatabaseEmpty('booking_tickets');
    }

    public function test_a_change_sent_again_with_its_creation_tells_staff_nothing_but_a_change_alone_does(): void
    {
        $creation = $this->ticketCreation((string) Str::ulid());
        $change = $this->entry('PATCH', 'booking_tickets', $creation['id'], ['name' => 'Marie Roy']);
        $this->uploadWithoutNotice([$creation, $change]);
        $this->uploadWithoutNotice($this->deletionsOf([$creation]));

        $this->uploadWithoutNotice([$creation, $change]);
        $this->upload([$change])->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('booking_tickets', ['id' => $creation['id']]);
    }

    public function test_someone_who_left_the_program_gets_the_same_answer_for_a_deleted_row_as_for_an_unknown_one(): void
    {
        $crudOf = fn (string $ticketId, ?string $checkInId = null): array => [
            $this->ticketCreation($ticketId),
            $this->entry('PATCH', 'booking_tickets', $ticketId, ['name' => 'Marie Roy']),
            ...$this->boarding($this->ticket->getKey(), $checkInId),
        ];
        $crud = $crudOf((string) Str::ulid());
        $this->uploadWithoutNotice($crud);
        $this->uploadWithoutNotice($this->deletionsOf($crud));
        $this->trip->program->users()->detach($this->staff);

        $deleted = $this->upload($crud);
        $unknown = $this->upload($crudOf((string) Str::ulid(), (string) Str::ulid()));

        $deleted->assertJsonPath('results.*.status', array_fill(0, 4, 'rejected'));
        $this->assertSame($unknown->json('results.*.errors'), $deleted->json('results.*.errors'));
    }

    private function assertBoardedOnceAs(string $passengerId): void
    {
        $passenger = Passenger::query()->sole();
        $this->assertSame($passengerId, $passenger->getKey());
        $this->assertSame($this->booking->getKey(), $passenger->check_in_id);
        $checkIn = CheckIn::query()->sole();
        $this->assertSame($this->booking->getKey(), $checkIn->booking_id);
        $this->assertSame($this->voyage->getKey(), $checkIn->voyage_id);
    }

    private function ticket(): BookingTicket
    {
        return BookingTicket::factory()->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function ticketCreation(string $id): array
    {
        return $this->entry('PUT', 'booking_tickets', $id, [
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
            'name' => 'Marie Tremblay',
        ]);
    }

    /**
     * What the control panel sends to board one ticket: the check-in has the id of the booking.
     *
     * @return array{array<string, mixed>, array<string, mixed>}
     */
    private function boarding(string $ticketId, ?string $checkInId = null): array
    {
        $bookingId = $this->booking->getKey();
        $checkInId ??= $bookingId;

        return [
            $this->entry('PUT', 'check_ins', $checkInId, [
                'booking_id' => $bookingId,
                'voyage_id' => $this->voyage->getKey(),
            ]),
            $this->entry('PUT', 'passengers', (string) Str::ulid(), [
                'voyage_id' => $this->voyage->getKey(),
                'name' => 'Marie Tremblay',
                'booking_id' => $bookingId,
                'booking_ticket_id' => $ticketId,
                'check_in_id' => $checkInId,
            ]),
        ];
    }

    /**
     * The passengers go first, like in the control panel.
     *
     * @param  list<array<string, mixed>>  $crud
     * @return list<array<string, mixed>>
     */
    private function deletionsOf(array $crud): array
    {
        return array_map(
            fn (array $entry): array => $this->entry('DELETE', $entry['type'], $entry['id']),
            array_reverse($crud),
        );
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
