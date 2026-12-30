<?php

namespace Tests\Feature;

use App\Actions\CancelPublicBookingAction;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Guide;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

/**
 * A device whose upload got no answer sends all of it again. Whatever it did, wherever the first upload stopped, and
 * whatever another device did meanwhile, what the server had received changes nothing any more and gets the same answer,
 * without its text once the program is deleted.
 *
 * Add what a device can newly send to {@see self::scenarios()}, rather than a test of its own.
 */
class PowerSyncUploadReplayTest extends TestCase
{
    use RefreshDatabase;

    /** What touches the most rows. The first upload stops at each change with these, and only at the end with the others. */
    private const array WIDEST_INTERFERENCES = ['everythingTakenBack', 'tripDone'];

    private const string ROUTE = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.554,45.508]]}';

    private User $staff;

    private Program $program;

    private Trip $trip;

    private Trip $otherTrip;

    private Booking $booking;

    private BookingTicket $ticket;

    private Boat $boat;

    private Guide $guide;

    private int $lastOpId = 0;

    private ?int $failingOpId = null;

    /** @var list<string>|null */
    private ?array $tables = null;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        Exceptions::fake();
        DB::connection()->beforeExecuting(function (string $query, array $bindings): void {
            if ($this->failingOpId !== null && str_contains($query, 'upload_journal') && in_array($this->failingOpId, $bindings, true)) {
                throw new RuntimeException('Database down.');
            }
        });
    }

    #[DataProvider('uploadsAndInterferences')]
    public function test_what_was_received_changes_nothing_when_it_is_sent_again(string $scenario, string $interference): void
    {
        $actions = array_column($this->prepare($scenario), 'tx_id');
        $count = count($actions);

        foreach (range(in_array($interference, self::WIDEST_INTERFERENCES, true) ? 1 : $count, $count) as $received) {
            // The server receives an action whole, or nothing of it.
            if (($actions[$received] ?? null) === $actions[$received - 1]) {
                continue;
            }

            $where = "{$scenario}, {$interference}, {$received} of {$count} received";
            $firstAnswer = $this->upload(array_slice($this->prepare($scenario), 0, $received));

            $crud = $this->prepare($scenario);
            $this->uploadUntil($crud, $received);
            $this->travel(1)->minutes();
            $this->interfere($interference, array_slice($crud, 0, $received));
            $this->travel(1)->minutes();
            $before = $this->state();

            $answer = $this->upload($crud);

            $this->assertSameAnswers($firstAnswer, array_slice($answer, 0, $received), $where);

            if ($received === $count) {
                $this->assertSame($before, $this->state(), $where);
            }

            $after = $this->state();
            $this->travel(1)->minutes();

            $this->assertSameAnswers($answer, $this->upload($crud), $where);
            $this->assertSame($after, $this->state(), $where);
        }
    }

    /**
     * @return iterable<string, array{string, string}>
     */
    public static function uploadsAndInterferences(): iterable
    {
        $scenarios = [
            'wholeDay', 'boardingUndoneThenDoneAgain', 'departureDeletedThenCreatedAgain', 'departureDeletedWithItsGuests',
            'departureUndone', 'departureWithWhatIsGone', 'correctedTimes', 'arrivalUndone', 'tripCancelledThenRestored', 'bookingChanged',
            'bookingCancelledThenRestored', 'tripRescheduled', 'announcedTooLate', 'refusals', 'actions', 'configuration',
            'programDeletedAtTheEnd',
        ];

        foreach ($scenarios as $scenario) {
            foreach (['nothing', 'everythingTakenBack', 'tripCancelled', 'tripDone', 'bookingMoved', 'bookingCancelledByGuest', 'programDeleted'] as $interference) {
                yield "{$scenario}, {$interference}" => [$scenario, $interference];
            }
        }
    }

    /**
     * What one device sends, in a program of its own.
     *
     * @return list<array<string, mixed>>
     */
    private function prepare(string $scenario): array
    {
        $this->travelTo($scenario === 'announcedTooLate' ? '2026-07-01 15:00:00' : '2026-07-01 12:00:00');
        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create(['timezone' => 'America/Toronto']);
        $this->trip = $this->trip('2026-07-01 14:00:00');
        $this->otherTrip = $this->trip('2026-07-01 18:00:00');
        $this->booking = Booking::factory()->forTrip($this->trip)->create([
            'contact_name' => 'Marie',
            'contact_email' => 'marie@example.com',
        ]);
        $this->ticket = BookingTicket::factory()->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
        ]);
        $this->boat = Boat::factory()->create(['program_id' => $this->program->getKey()]);
        $this->guide = Guide::factory()->create(['program_id' => $this->program->getKey()]);

        return $this->{$scenario}();
    }

    private function trip(string $departure): Trip
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create(['scheduled_departure_at' => $departure]);
        $trip->product->update(['capacity' => 3]);

        return $trip;
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function wholeDay(): array
    {
        $sale = $this->sale();

        return [
            ...$sale,
            $this->creation(),
            ...$this->crew(),
            $this->boarding($sale[0]['id'], $sale[1]['id']),
            $this->boarding(),
            $this->start('14:00'),
            $this->arrival('15:00'),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function boardingUndoneThenDoneAgain(): array
    {
        $boarding = $this->boarding();

        return [
            $this->creation(),
            $boarding,
            $this->entry('PATCH', 'passengers', $boarding['id'], ['notes' => 'Window seat']),
            $this->entry('DELETE', 'passengers', $boarding['id']),
            $this->boarding(),
            $this->entry('PATCH', 'booking_tickets', $this->ticket->getKey(), ['released_at' => '2026-07-01T13:58:00.000Z']),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function departureDeletedThenCreatedAgain(): array
    {
        return [
            $this->creation(),
            ...$this->crew(),
            $this->departurePatch(['water_route_id' => $this->otherTrip->product->water_route_id]),
            $this->entry('DELETE', 'voyages', $this->trip->getKey(), ['seen_passenger_ids' => []]),
            $this->creation(),
            $this->boarding(),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function departureDeletedWithItsGuests(): array
    {
        $boarding = $this->boarding();

        return [
            $this->creation(),
            $boarding,
            $this->entry('PATCH', 'passengers', $boarding['id'], ['notes' => 'Window seat']),
            $this->entry('DELETE', 'voyages', $this->trip->getKey(), ['seen_passenger_ids' => [$boarding['id']]]),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function departureUndone(): array
    {
        return [
            $this->creation(),
            ...$this->crew(),
            $this->start('14:00'),
            $this->departurePatch(['status' => 'ready', 'started_at' => null, 'undone_started_at' => $this->at('14:00')]),
            $this->start('14:20'),
        ];
    }

    /**
     * One action, whose route and boat another device deleted before the first upload.
     *
     * @return list<array<string, mixed>>
     */
    private function departureWithWhatIsGone(): array
    {
        $this->trip->product->waterRoute->update(['name' => 'Lake']);
        $creation = $this->creation();
        $creation['data']['water_route_id'] = (string) Str::ulid();

        return $this->action(
            $creation,
            $this->boarding(),
            $this->entry('PUT', 'voyage_boat', (string) Str::ulid(), ['voyage_id' => $this->trip->getKey(), 'boat_id' => (string) Str::ulid()]),
            $this->start('14:00'),
        );
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function correctedTimes(): array
    {
        return [
            $this->creation(),
            ...$this->crew(),
            $this->start('14:00'),
            $this->departurePatch(['started_at' => $this->at('13:55'), 'replaced_started_at' => $this->at('14:00')]),
            $this->departurePatch([
                'started_at' => $this->at('13:50'),
                'replaced_started_at' => $this->at('13:55'),
                'water_route_id' => $this->otherTrip->product->water_route_id,
            ]),
            $this->arrival('15:00'),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function arrivalUndone(): array
    {
        return [
            $this->creation(),
            ...$this->crew(),
            $this->start('14:00'),
            $this->arrival('15:00'),
            $this->departurePatch(['status' => 'underway', 'arrived_at' => null, 'undone_arrived_at' => $this->at('15:00')]),
            $this->arrival('15:20'),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function tripCancelledThenRestored(): array
    {
        return [
            $this->creation('cancelled'),
            ...$this->sale(),
            $this->departurePatch(['status' => 'draft', 'cancellation_reason' => null]),
            $this->creation(),
            $this->boarding(),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function bookingChanged(): array
    {
        $added = $this->ticketCreation($this->booking->getKey());

        return [
            $added,
            $this->bookingPatch(['contact_name' => 'Marie-Eve']),
            $this->entry('PATCH', 'booking_tickets', $added['id'], ['name' => 'Paul']),
            $this->entry('DELETE', 'booking_tickets', $added['id']),
            $this->bookingPatch(['trip_id' => $this->otherTrip->getKey()]),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function bookingCancelledThenRestored(): array
    {
        return [
            $this->bookingPatch(['deleted_at' => $this->at('11:50'), 'cancelled_by' => 'staff', 'is_email_announced' => true]),
            $this->bookingPatch(['deleted_at' => null, 'cancelled_by' => null]),
            $this->bookingPatch(['deleted_at' => $this->at('11:55'), 'cancelled_by' => 'staff', 'is_email_announced' => true]),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function tripRescheduled(): array
    {
        return [
            $this->reschedule('14:30', previous: '14:00'),
            $this->bookingPatch(['contact_name' => 'Marie-Eve']),
            $this->reschedule('14:45', previous: '14:30'),
        ];
    }

    /**
     * The warnings about the emails that did not leave come once the whole upload is applied.
     *
     * @return list<array<string, mixed>>
     */
    private function announcedTooLate(): array
    {
        return [
            $this->reschedule('14:30', previous: '14:00'),
            $this->bookingPatch(['deleted_at' => $this->at('13:30'), 'cancelled_by' => 'staff', 'is_email_announced' => true]),
            $this->creation('cancelled'),
            ...$this->sale(),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function refusals(): array
    {
        return [
            $this->creation(),
            $this->start('14:00'),
            ...$this->sale(),
            ...$this->sale(),
            ...$this->sale(),
            $this->entry('PATCH', 'boats', (string) Str::ulid(), ['name' => 'Unknown']),
            $this->entry('PATCH', 'unknown', (string) Str::ulid(), ['name' => 'Unknown']),
        ];
    }

    /**
     * Two sales whose guests board at once, the second one refused for lack of seats, then the departure.
     *
     * @return list<array<string, mixed>>
     */
    private function actions(): array
    {
        [$sale, $refusedSale] = [$this->sale(), $this->sale()];
        $refusedTickets = array_map(fn (): array => $this->ticketCreation($refusedSale[0]['id']), range(1, 2));

        return [
            ...$this->action($sale[0], $sale[1], $this->creation(), $this->boarding($sale[0]['id'], $sale[1]['id'])),
            ...$this->action(...$refusedSale, ...$refusedTickets, ...[$this->boarding($refusedSale[0]['id'], $refusedSale[1]['id'])]),
            ...$this->action($this->boarding(), $this->bookingPatch(['confirmation_expires_at' => null])),
            ...$this->action(...$this->crew(), ...[$this->start('14:00')]),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function configuration(): array
    {
        $programId = ['program_id' => $this->program->getKey()];
        $boat = $this->entry('PUT', 'boats', (string) Str::ulid(), [...$programId, 'name' => 'Rabaska', 'capacity' => 4]);
        $day = $this->entry('PUT', 'template_days', (string) Str::ulid(), [...$programId, 'name' => 'Weekend']);
        $route = $this->entry('PUT', 'water_routes', (string) Str::ulid(), [
            ...$programId, 'name' => 'Lake', 'duration_minutes' => 60, 'trace' => self::ROUTE,
        ]);
        $product = $this->entry('PUT', 'products', (string) Str::ulid(), [...$programId, 'name' => 'Sunset', 'capacity' => 8]);
        $trip = $this->entry('PUT', 'trips', (string) Str::ulid(), [
            ...$programId,
            'product_id' => $product['id'],
            'scheduled_departure_at' => $this->at('20:00'),
            'ticket_setup' => null,
        ]);

        return [
            $boat,
            $this->entry('PATCH', 'boats', $boat['id'], ['name' => 'Canoe']),
            $this->entry('PATCH', 'boats', $boat['id'], ['retired_at' => $this->at('11:50')]),
            $this->entry('PATCH', 'boats', $boat['id'], ['retired_at' => null]),
            $this->entry('DELETE', 'guides', $this->guide->getKey()),
            $day,
            $this->entry('PUT', 'template_day_dates', (string) Str::ulid(), [
                ...$programId, 'template_day_id' => $day['id'], 'service_date' => '2026-07-02',
            ]),
            $route,
            $product,
            $trip,
            $this->entry('DELETE', 'trips', $trip['id']),
            $this->entry('DELETE', 'template_days', $day['id']),
            $this->entry('PATCH', 'programs', $this->program->getKey(), ['name' => 'Tours']),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function programDeletedAtTheEnd(): array
    {
        return [...$this->announcedTooLate(), $this->entry('DELETE', 'programs', $this->program->getKey())];
    }

    /**
     * What another device does between the two uploads. The server may refuse it.
     *
     * @param  list<array<string, mixed>>  $received
     */
    private function interfere(string $interference, array $received): void
    {
        $crud = match ($interference) {
            'nothing' => [],
            'everythingTakenBack' => array_map(
                fn (array $entry): array => $this->entry('DELETE', $entry['type'], $entry['id']),
                array_values(array_filter(array_reverse($received), static fn (array $entry): bool => $entry['op'] === 'PUT')),
            ),
            'tripCancelled' => [$this->creation('cancelled')],
            'tripDone' => [$this->creation(), ...$this->crew(), $this->boarding(), $this->start('14:10'), $this->arrival('15:10')],
            'bookingMoved' => [
                $this->bookingPatch(['contact_name' => 'Julie', 'trip_id' => $this->otherTrip->getKey()]),
                $this->entry('PATCH', 'booking_tickets', $this->ticket->getKey(), ['name' => 'Julie']),
            ],
            'bookingCancelledByGuest', 'programDeleted' => [],
        };

        if ($crud !== []) {
            $this->upload($crud, clientId: 'other-device');
        }

        $booking = $this->booking->fresh();

        if ($interference === 'bookingCancelledByGuest' && $booking !== null && ! $booking->trashed()) {
            rescue(static fn () => app(CancelPublicBookingAction::class)->cancelBooking($booking, 'booking'), report: false);
        }

        if ($interference === 'programDeleted') {
            // Whoever is on board: the app would refuse it.
            DB::table('programs')->where('id', $this->program->getKey())->delete();
        }
    }

    /**
     * Sends everything, and loses the answer: the server stops after the first changes, or answers once all are there.
     *
     * @param  list<array<string, mixed>>  $crud
     */
    private function uploadUntil(array $crud, int $received): void
    {
        $this->failingOpId = $crud[$received]['op_id'] ?? null;
        $response = $this->send($crud, 'device');
        // A change that the server does not understand is refused before it is looked for in the journal.
        $received === count($crud) || $crud[$received]['type'] === 'unknown'
            ? $response->assertOk()
            : $response->assertInternalServerError();
        $this->failingOpId = null;
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     * @return list<list<mixed>> The answer about each change, without its id.
     */
    private function upload(array $crud, string $clientId = 'device'): array
    {
        $results = $this->send($crud, $clientId)->assertOk()->assertJsonCount(count($crud), 'results')->json('results');

        return array_map(static fn (array $result): array => [
            $result['type'], $result['op'], $result['status'], $result['errors'], $result['warnings'],
        ], $results);
    }

    /**
     * The deletion of the program empties the text of the answers: what became of the changes stays the same.
     *
     * @param  list<list<mixed>>  $expected
     * @param  list<list<mixed>>  $actual
     */
    private function assertSameAnswers(array $expected, array $actual, string $where): void
    {
        $isDeleted = $this->program->fresh() === null;
        $toCompare = static fn (array $answer): array => $isDeleted ? array_slice($answer, 0, 3) : $answer;

        $this->assertSame(array_map($toCompare, $expected), array_map($toCompare, $actual), $where);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function send(array $crud, string $clientId): TestResponse
    {
        return $this->actingAs($this->staff)->postJson('/api/powersync/upload', ['client_id' => $clientId, 'crud' => $crud]);
    }

    /**
     * Every row of the database, and the number of emails sent.
     *
     * @return array{rows: list<string>, emails: int}
     */
    private function state(): array
    {
        $this->tables ??= array_column(Schema::getTables(schema: 'public'), 'name');
        $rows = DB::select(implode(' UNION ALL ', array_map(
            static fn (string $table): string => "SELECT '{$table}' AS name, \"{$table}\"::text AS row FROM \"{$table}\"",
            $this->tables,
        )));

        return [
            'rows' => collect($rows)->map(static fn (object $row): string => "{$row->name} {$row->row}")->sort()->values()->all(),
            'emails' => collect(Notification::sentNotifications())->flatten(3)->count(),
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function sale(): array
    {
        $bookingId = (string) Str::ulid();

        return [
            $this->entry('PUT', 'bookings', $bookingId, [
                'program_id' => $this->program->getKey(),
                'trip_id' => $this->trip->getKey(),
                'contact_name' => 'Walk-in',
                'contact_email' => 'walk-in@example.com',
            ]),
            $this->ticketCreation($bookingId),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function ticketCreation(string $bookingId): array
    {
        return $this->entry('PUT', 'booking_tickets', (string) Str::ulid(), [
            'booking_id' => $bookingId,
            'ticket_type_id' => $this->ticket->ticket_type_id,
            'name' => 'Walk-in',
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function bookingPatch(array $data): array
    {
        return $this->entry('PATCH', 'bookings', $this->booking->getKey(), $data);
    }

    /**
     * @return array<string, mixed>
     */
    private function reschedule(string $time, string $previous): array
    {
        return $this->entry('PATCH', 'trips', $this->trip->getKey(), [
            'scheduled_departure_at' => $this->at($time),
            'announced_previous_departure_at' => $this->at($previous),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function creation(string $status = 'ready'): array
    {
        return $this->entry('PUT', 'voyages', $this->trip->getKey(), [
            'program_id' => $this->program->getKey(),
            'trip_id' => $this->trip->getKey(),
            'water_route_id' => $this->trip->product->water_route_id,
            'status' => $status,
            'creation_id' => (string) Str::ulid(),
        ]);
    }

    /**
     * @return list<array<string, mixed>>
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
    private function boarding(?string $bookingId = null, ?string $ticketId = null): array
    {
        return $this->entry('PUT', 'passengers', (string) Str::ulid(), [
            'voyage_id' => $this->trip->getKey(),
            'name' => 'Marie',
            'booking_id' => $bookingId ?? $this->booking->getKey(),
            'booking_ticket_id' => $ticketId ?? $this->ticket->getKey(),
            'program_id' => $this->program->getKey(),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function start(string $time): array
    {
        return $this->departurePatch(['status' => 'underway', 'started_at' => $this->at($time)]);
    }

    /**
     * @return array<string, mixed>
     */
    private function arrival(string $time): array
    {
        return $this->departurePatch(['status' => 'completed', 'arrived_at' => $this->at($time)]);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function departurePatch(array $data): array
    {
        return $this->entry('PATCH', 'voyages', $this->trip->getKey(), $data);
    }

    private function at(string $time): string
    {
        return "2026-07-01T{$time}:00.123Z";
    }

    /**
     * What staff did at once: a device gives its changes the same number.
     *
     * @param  array<string, mixed>  ...$entries
     * @return list<array<string, mixed>>
     */
    private function action(array ...$entries): array
    {
        return array_map(static fn (array $entry): array => [...$entry, 'tx_id' => $entries[0]['tx_id']], array_values($entries));
    }

    /**
     * Numbered like in the queue of a device.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function entry(string $op, string $type, string $id, array $data = []): array
    {
        return [
            'op_id' => ++$this->lastOpId,
            'tx_id' => $this->lastOpId,
            'op' => $op,
            'type' => $type,
            'id' => $id,
            'data' => $data,
            'program_id' => $this->program->getKey(),
        ];
    }
}
