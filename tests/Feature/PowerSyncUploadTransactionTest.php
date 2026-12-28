<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingModifiedNotification;
use App\Support\Trips\TripSeatOccupancy;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

/**
 * The changes that staff made in one action share the number of their transaction (`tx_id`): the server applies all of
 * them, or none. Whoever boarded stays on the manifest either way.
 */
class PowerSyncUploadTransactionTest extends TestCase
{
    use NumbersUploads, RefreshDatabase;

    private const string FULL = 'This trip does not have enough remaining capacity.';

    private const string BOOKING_LOST = 'This booking is not saved: whoever boarded with it stays on the manifest without a booking.';

    private User $staff;

    private Program $program;

    private TicketType $ticketType;

    private Trip $trip;

    private Boat $boat;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->travelTo('2026-07-01 12:00:00');
        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create();
        $this->trip = $this->trip(capacity: 2);
        $this->boat = Boat::factory()->create(['program_id' => $this->program->getKey()]);
    }

    public function test_a_group_sold_offline_is_refused_whole_when_only_a_part_of_it_still_fits(): void
    {
        $sale = $this->sale(tickets: 4);

        $this->upload($this->action($sale))
            ->assertJsonPath('results.*.status', array_fill(0, 5, 'rejected'))
            ->assertJsonPath('results.*.errors', array_fill(0, 5, ['data' => [self::FULL]]));

        $this->assertDatabaseEmpty('bookings');
        $this->assertDatabaseEmpty('booking_tickets');
    }

    public function test_a_booking_that_cannot_move_to_a_full_trip_does_not_take_back_the_seat_given_away(): void
    {
        $this->booking($this->trip, tickets: 2);
        $previousTrip = $this->trip(capacity: 2);
        $booking = $this->booking($previousTrip, tickets: 1);
        $ticket = $booking->bookingTickets()->sole();
        $ticket->update(['released_at' => '2026-07-01 11:55:00']);

        $this->upload($this->action([
            $this->entry('PATCH', 'bookings', $booking->getKey(), ['trip_id' => $this->trip->getKey(), 'contact_name' => 'Julie']),
            $this->entry('PATCH', 'booking_tickets', $ticket->getKey(), ['released_at' => null]),
        ]))->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertNotNull($ticket->fresh()->released_at);
        $this->assertDatabaseHas('bookings', ['id' => $booking->getKey(), 'trip_id' => $previousTrip->getKey(), 'contact_name' => $booking->contact_name]);
    }

    /**
     * An app not updated yet writes one row at a time: each change is an action of its own.
     */
    public function test_changes_that_were_written_apart_are_still_accepted_one_by_one(): void
    {
        $sale = $this->sale(tickets: 4);
        $apart = array_map(static fn (array $entry, int $txId): array => [...$entry, 'tx_id' => $txId], $sale, array_keys($sale));

        $this->upload($apart)->assertJsonPath('results.*.status', ['applied', 'applied', 'applied', 'rejected', 'rejected']);

        $this->assertDatabaseCount('booking_tickets', 2);
    }

    public function test_guests_sold_and_boarded_in_an_action_that_is_refused_stay_on_the_manifest_without_their_booking(): void
    {
        $sale = $this->sale(tickets: 3);
        $action = $this->action([
            ...$sale,
            $this->creation(),
            ...array_map(fn (array $ticket): array => $this->boarding($sale[0]['id'], $ticket['id']), array_slice($sale, 1)),
        ]);
        $reasons = [
            'data' => [self::FULL],
            'on_board' => [
                'The 3 guests checked in with this action stay on the manifest.',
                self::BOOKING_LOST,
                'This trip now has more people than seats.',
            ],
        ];

        foreach (range(1, 2) as $_) {
            $this->upload($action)
                ->assertJsonPath('results.*.status', [...array_fill(0, 5, 'rejected'), ...array_fill(0, 3, 'applied')])
                ->assertJsonPath('results.*.errors', [...array_fill(0, 5, $reasons), null, null, null])
                ->assertJsonPath('results.*.warnings', array_fill(0, 8, null));

            $this->assertDatabaseEmpty('bookings');
            $this->assertDatabaseEmpty('booking_tickets');
            $this->assertSame(3, Passenger::query()->where('voyage_id', $this->trip->getKey())->whereNull(['booking_id', 'booking_ticket_id'])->count());
            $this->assertSame(3, TripSeatOccupancy::forTrip($this->trip->getKey()));
        }
    }

    /**
     * The app sold first and boarded next, in two actions, before it wrote them together.
     */
    public function test_a_guest_boarded_after_a_sale_that_is_refused_stays_on_the_manifest_without_their_booking(): void
    {
        $sale = $this->sale(tickets: 3);

        $this->upload([
            ...$this->action($sale),
            ...$this->action([$this->creation()]),
            ...$this->action([$this->boarding($sale[0]['id'], $sale[1]['id'])]),
        ])
            ->assertJsonPath('results.*.status', [...array_fill(0, 4, 'rejected'), 'applied', 'applied'])
            ->assertJsonPath('results.5.warnings', [self::BOOKING_LOST]);

        $this->assertDatabaseHas('passengers', ['voyage_id' => $this->trip->getKey(), 'name' => 'Marie', 'booking_id' => null]);
    }

    public function test_a_boarding_that_the_device_took_back_does_not_keep_the_guest_of_a_refused_action(): void
    {
        $sale = $this->sale(tickets: 3);
        $boarding = $this->boarding($sale[0]['id'], $sale[1]['id']);

        $this->upload([
            ...$this->action([...$sale, $this->creation(), $boarding]),
            ...$this->action([$this->entry('DELETE', 'passengers', $boarding['id'])]),
        ])
            ->assertJsonPath('results.*.status', [...array_fill(0, 6, 'rejected'), 'applied'])
            ->assertJsonPath('results.0.errors', ['data' => [self::FULL]]);

        $this->assertDatabaseEmpty('passengers');
    }

    public function test_a_departure_is_refused_whole_and_still_takes_the_guests_who_board_next(): void
    {
        $booking = $this->booking($this->trip, tickets: 1);
        $foreignBoat = Boat::factory()->create();

        $this->upload($departure = $this->action([
            $this->creation(),
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'boat_id' => $this->boat->getKey()]),
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'boat_id' => $foreignBoat->getKey()]),
            $this->entry('PATCH', 'voyages', $this->trip->getKey(), ['status' => 'underway', 'started_at' => '2026-07-01T12:00:00.000Z']),
        ]))
            ->assertJsonPath('results.*.status', array_fill(0, 4, 'rejected'))
            ->assertJsonPath('results.*.errors', array_fill(0, 4, ['boat_id' => ['The boat must belong to the same program as the voyage.']]));

        $this->assertDatabaseEmpty('voyages');
        $this->assertDatabaseEmpty('voyage_boat');

        $this->upload([
            ...$departure,
            ...$this->action([$this->boarding($booking->getKey(), $booking->bookingTickets()->sole()->getKey())]),
        ])->assertJsonPath('results.4.status', 'applied');

        $this->assertDatabaseHas('passengers', ['voyage_id' => $this->trip->getKey(), 'booking_id' => $booking->getKey()]);
        $this->assertDatabaseHas('voyages', ['id' => $this->trip->getKey(), 'status' => 'ready']);
    }

    public function test_the_departure_of_another_device_takes_the_guests_of_a_refused_action(): void
    {
        $departure = Voyage::factory()->forTrip($this->trip)->create(['status' => 'ready']);
        $sale = $this->sale(tickets: 3);

        $this->upload($this->action([...$sale, $this->creation(), $this->boarding($sale[0]['id'], $sale[1]['id'])]))
            ->assertJsonPath('results.5.status', 'applied');

        $this->assertDatabaseHas('passengers', ['voyage_id' => $departure->getKey()]);
        $this->assertDatabaseCount('voyages', 1);
    }

    /**
     * Whoever may not see the program learns nothing of it, and leaves nothing in it.
     */
    public function test_an_action_on_two_programs_needs_the_right_to_both(): void
    {
        $foreignTrip = Trip::factory()->withWaterRoute()->create();
        $foreignBooking = Booking::factory()->forTrip($foreignTrip)->create();

        $this->upload($this->action([
            $this->entry('PATCH', 'boats', $this->boat->getKey(), ['name' => 'Canoe']),
            [...$this->creation(), 'id' => $foreignTrip->getKey(), 'data' => [
                ...$this->creation()['data'], 'trip_id' => $foreignTrip->getKey(), 'water_route_id' => $foreignTrip->product->water_route_id,
            ]],
            [...$this->boarding($foreignBooking->getKey(), null), 'data' => [
                'voyage_id' => $foreignTrip->getKey(), 'booking_id' => $foreignBooking->getKey(), 'name' => 'Marie',
            ]],
        ]))->assertJsonPath('results.*.status', ['rejected', 'rejected', 'rejected']);

        $this->assertDatabaseHas('boats', ['id' => $this->boat->getKey(), 'name' => $this->boat->name]);
        $this->assertDatabaseEmpty('voyages');
        $this->assertDatabaseEmpty('voyage_creations');
        $this->assertDatabaseEmpty('passengers');
    }

    public function test_a_change_that_the_server_does_not_understand_refuses_the_others_of_its_action(): void
    {
        $this->upload($this->action([
            $this->entry('PATCH', 'boats', $this->boat->getKey(), ['name' => 'Canoe']),
            $this->entry('PUT', 'unknown', (string) Str::ulid(), ['name' => 'Canoe']),
        ]))->assertJsonPath('results.*.status', ['rejected', 'rejected']);

        $this->assertDatabaseHas('boats', ['id' => $this->boat->getKey(), 'name' => $this->boat->name]);
    }

    public function test_a_server_that_stops_in_the_middle_of_an_action_keeps_nothing_of_it(): void
    {
        Exceptions::fake();
        $this->trip = $this->trip(capacity: 4);
        $action = $this->action($this->sale(tickets: 4));
        $isStopped = true;
        DB::connection()->beforeExecuting(function (string $query, array $bindings) use (&$isStopped, $action): void {
            if ($isStopped && str_starts_with($query, 'insert into "booking_tickets"') && in_array($action[3]['id'], $bindings, true)) {
                throw new RuntimeException('Server stopped.');
            }
        });

        $this->send($action)->assertInternalServerError();

        foreach (['bookings', 'booking_tickets', 'upload_journal'] as $table) {
            $this->assertDatabaseEmpty($table);
        }

        $isStopped = false;
        $this->upload($action)->assertJsonPath('results.*.status', array_fill(0, 5, 'applied'));
        $this->assertDatabaseCount('booking_tickets', 4);
    }

    /**
     * A refused action tells nobody anything, and does not hide what the next one changes.
     */
    public function test_the_guest_reads_only_what_the_actions_that_are_not_refused_changed(): void
    {
        $this->booking($this->trip, tickets: 2);
        $trip = $this->trip(capacity: 2);
        $booking = $this->booking($trip, tickets: 1);

        $this->upload([
            ...$this->action([
                $this->entry('PATCH', 'bookings', $booking->getKey(), ['contact_name' => 'Julie']),
                $this->entry('PATCH', 'bookings', $booking->getKey(), ['trip_id' => $this->trip->getKey()]),
            ]),
            ...$this->action([$this->entry('PATCH', 'bookings', $booking->getKey(), ['contact_name' => 'Marie-Eve'])]),
        ])->assertJsonPath('results.*.status', ['rejected', 'rejected', 'applied']);

        Notification::assertCount(1);
        Notification::assertSentOnDemand(
            BookingModifiedNotification::class,
            static fn (BookingModifiedNotification $notification): bool => $notification->booking->contact_name === 'Marie-Eve'
                && $notification->before?->productName === $trip->product->name,
        );
    }

    private function trip(int $capacity): Trip
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create(['scheduled_departure_at' => '2026-07-01 12:05:00']);
        $trip->product->update(['capacity' => $capacity]);

        return $trip;
    }

    private function booking(Trip $trip, int $tickets): Booking
    {
        $booking = Booking::factory()->forTrip($trip)->create(['contact_email' => 'marie@example.com']);
        BookingTicket::factory()->count($tickets)->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        return $booking;
    }

    /**
     * @return list<array<string, mixed>> The booking, then its tickets.
     */
    private function sale(int $tickets): array
    {
        $bookingId = (string) Str::ulid();

        return [
            $this->entry('PUT', 'bookings', $bookingId, [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'contact_name' => 'Marie',
                'contact_email' => 'marie@example.com',
                'contact_phone' => null,
            ]),
            ...array_map(fn (): array => $this->entry('PUT', 'booking_tickets', (string) Str::ulid(), [
                'booking_id' => $bookingId,
                'ticket_type_id' => $this->ticketType->getKey(),
                'name' => 'Marie',
                'email' => null,
                'country' => 'CA',
                'custom_fields' => '{}',
            ]), range(1, $tickets)),
        ];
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
     * @return array<string, mixed>
     */
    private function boarding(string $bookingId, ?string $ticketId): array
    {
        return $this->entry('PUT', 'passengers', (string) Str::ulid(), [
            'voyage_id' => $this->trip->getKey(),
            'name' => 'Marie',
            'booking_id' => $bookingId,
            'booking_ticket_id' => $ticketId,
            'notes' => null,
        ]);
    }

    /**
     * @param  ?array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, ?array $data = null): array
    {
        return $this->numbered(['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]);
    }

    /**
     * What staff did at once: a device gives its changes the same number.
     *
     * @param  list<array<string, mixed>>  $entries
     * @return list<array<string, mixed>>
     */
    private function action(array $entries): array
    {
        return array_map(static fn (array $entry): array => [...$entry, 'tx_id' => $entries[0]['op_id']], $entries);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud): TestResponse
    {
        return $this->send($crud)->assertOk();
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function send(array $crud): TestResponse
    {
        return $this->actingAs($this->staff)->postJson('/api/powersync/upload', ['client_id' => self::CLIENT_ID, 'crud' => $crud]);
    }
}
