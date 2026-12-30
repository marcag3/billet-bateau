<?php

namespace Tests\Feature;

use App\Enums\ProgramRole;
use App\Enums\VoyageStatus;
use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TemplateDay;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Models\WaterRoute;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

/**
 * The owner deletes a program on a device that may not know who boarded from another one.
 */
class PowerSyncUploadProgramDeletionTest extends TestCase
{
    use RefreshDatabase;

    private const string REFUSED = 'Guests are on board the voyage of June 1 at 10:30 AM. In “Voyages”, mark its arrival, or delete it if it never left. Then delete the program again.';

    private const string UPCOMING = 'A booking is still to come, on :departure. First cancel its trip in “Control panel”, to tell the guest. If the trip cannot be cancelled, cancel the booking in “Bookings”. Then delete the program again.';

    private const string DELETED = 'This program was deleted. This change could not be saved.';

    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-07-15 12:00:00');
        $this->owner = User::factory()->create();
    }

    #[TestWith([VoyageStatus::Draft])]
    #[TestWith([VoyageStatus::Ready])]
    #[TestWith([VoyageStatus::Underway])]
    public function test_a_program_with_a_guest_on_board_is_refused_and_stays_whole(VoyageStatus $status): void
    {
        Storage::fake('s3');
        Storage::disk('s3')->put('uploads/banner.png', 'x');
        $program = $this->program(['banner_object_key' => 'uploads/banner.png']);
        $boat = Boat::factory()->create(['program_id' => $program->getKey()]);
        $voyage = $this->departure($program, $status);
        $booking = Booking::factory()->forTrip($voyage->trip)->create();
        $passenger = Passenger::factory()->forVoyage($voyage)->create();

        $this->deleteProgram($program)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['program' => [self::REFUSED]]);

        foreach ([$program, $boat, $voyage->trip, $voyage, $booking, $passenger] as $row) {
            $this->assertModelExists($row);
        }
        Storage::disk('s3')->assertExists('uploads/banner.png');
    }

    #[TestWith([VoyageStatus::Completed, true])]
    #[TestWith([VoyageStatus::Cancelled, true])]
    #[TestWith([VoyageStatus::Ready, false])]
    #[TestWith([VoyageStatus::Underway, false])]
    public function test_a_program_is_deleted_when_its_departures_are_over_or_empty(VoyageStatus $status, bool $hasGuest): void
    {
        $program = $this->program();
        $voyage = $this->departure($program, $status);
        $otherProgram = $this->program();
        $guestElsewhere = Passenger::factory()->forVoyage($this->departure($otherProgram, VoyageStatus::Underway))->create();
        if ($hasGuest) {
            Passenger::factory()->forVoyage($voyage)->create();
        }

        // Its answer may get lost: the device then sends it again.
        foreach (range(1, 2) as $_) {
            $this->deleteProgram($program)
                ->assertJsonPath('results.0.status', 'applied')
                ->assertJsonPath('results.0.warnings', null);
        }

        $this->assertModelMissing($program);
        $this->assertModelMissing($voyage);
        $this->assertSame([$guestElsewhere->getKey()], Passenger::query()->pluck('id')->all());
    }

    /**
     * Nobody would tell its guest, who would come to the dock.
     */
    #[TestWith(['2026-07-16 14:30:00', null, null, 'July 16 at 10:30 AM'], 'tomorrow')]
    #[TestWith(['2026-07-16 14:30:00', VoyageStatus::Draft, null, 'July 16 at 10:30 AM'], 'in draft')]
    #[TestWith(['2026-07-16 14:30:00', VoyageStatus::Ready, null, 'July 16 at 10:30 AM'], 'boarding')]
    #[TestWith(['2026-07-16 14:30:00', null, '2026-07-15 12:10:00', 'July 16 at 10:30 AM'], 'on hold')]
    #[TestWith(['2026-07-15 04:30:00', null, null, 'July 15 at 12:30 AM'], 'late since the start of the day')]
    public function test_a_program_with_an_upcoming_booking_is_refused_and_stays_whole(string $departureAt, ?VoyageStatus $status, ?string $holdUntil, string $named): void
    {
        $program = $this->program();
        $booking = $this->booking($program, $departureAt, $status, ['confirmation_expires_at' => $holdUntil]);

        $this->deleteProgram($program)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['program' => [str_replace(':departure', $named, self::UPCOMING)]]);

        $this->assertModelExists($program);
        $this->assertModelExists($booking);
    }

    /**
     * @param  array<string, string>  $attributes
     */
    #[TestWith(['2026-07-16 14:30:00', null, ['deleted_at' => '2026-07-14 12:00:00']], 'cancelled')]
    #[TestWith(['2026-07-16 14:30:00', null, ['confirmation_expires_at' => '2026-07-15 12:00:00']], 'not confirmed in time')]
    #[TestWith(['2026-07-16 14:30:00', VoyageStatus::Cancelled, []], 'on a cancelled trip')]
    #[TestWith(['2026-07-15 14:30:00', VoyageStatus::Underway, []], 'on a trip that left early')]
    #[TestWith(['2026-07-15 11:30:00', VoyageStatus::Completed, []], 'on a trip that is back')]
    #[TestWith(['2026-07-15 03:30:00', null, []], 'on a trip of the day before that never left')]
    public function test_a_booking_that_nobody_waits_for_does_not_keep_the_program(string $departureAt, ?VoyageStatus $status, array $attributes): void
    {
        $program = $this->program();
        $this->booking($program, $departureAt, $status, $attributes);
        $this->booking($this->program(), '2026-07-16 14:30:00');

        $this->deleteProgram($program)->assertJsonPath('results.0.status', 'applied');

        $this->assertModelMissing($program);
    }

    #[TestWith(['en-CA', '2 bookings are still to come, the first on July 16 at 10:30 AM. First cancel your upcoming trips in “Control panel”, to tell the guests. If a trip cannot be cancelled, cancel its bookings in “Bookings”. Then delete the program again.'])]
    #[TestWith(['fr-CA', "2 réservations sont à venir, la première le 16 juillet à 10 h 30. Annulez d'abord vos sorties à venir dans « Contrôle », pour prévenir les clients. Si une sortie ne peut pas être annulée, annulez ses réservations dans « Réservations ». Supprimez ensuite le programme de nouveau."])]
    public function test_several_upcoming_bookings_are_counted_and_the_earliest_is_named(string $locale, string $reason): void
    {
        $program = $this->program();
        $this->booking($program, '2026-08-01 14:30:00');
        $this->booking($program, '2026-07-16 14:30:00');

        $this->deleteProgram($program, $locale)->assertJsonPath('results.0.errors.program', [$reason]);
    }

    public function test_the_deletion_works_once_the_trip_is_cancelled_and_its_guest_is_told(): void
    {
        $program = $this->program();
        $trip = $this->booking($program, '2026-07-16 14:30:00', null, ['contact_email' => 'marie@example.com'])->trip;

        $this->upload([
            ['op' => 'PUT', 'type' => 'voyages', 'id' => $trip->getKey(), 'data' => [
                'program_id' => $program->getKey(), 'trip_id' => $trip->getKey(), 'water_route_id' => $trip->product->water_route_id, 'status' => 'cancelled',
            ]],
            ['op' => 'DELETE', 'type' => 'programs', 'id' => $program->getKey()],
        ])->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertModelMissing($program);
        $this->assertCount(1, Mail::mailer()->getSymfonyTransport()->messages());
    }

    public function test_the_deletion_works_once_the_arrival_is_marked(): void
    {
        $program = $this->program();
        $voyage = $this->departure($program, VoyageStatus::Underway);
        Passenger::factory()->forVoyage($voyage)->create();
        $this->deleteProgram($program)->assertJsonPath('results.0.errors.program', [self::REFUSED]);

        $this->upload([
            ['op' => 'PATCH', 'type' => 'voyages', 'id' => $voyage->getKey(), 'data' => ['status' => 'completed', 'arrived_at' => '2026-06-01T15:30:00.000Z']],
            ['op' => 'DELETE', 'type' => 'programs', 'id' => $program->getKey()],
        ])->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertModelMissing($program);
    }

    /**
     * @param  array<string, string|null>  $times
     */
    #[DataProvider('departuresWithoutATrip')]
    public function test_a_departure_without_a_trip_is_named_by_the_time_it_has(array $times, string $named): void
    {
        $program = $this->program();
        $voyage = Voyage::factory()
            ->adHoc($this->owner, WaterRoute::factory()->create(['program_id' => $program->getKey()]))
            ->create(['status' => VoyageStatus::Underway, ...$times]);
        Passenger::factory()->forVoyage($voyage)->create();

        $this->deleteProgram($program)
            ->assertJsonPath('results.0.errors.program', [str_replace('June 1 at 10:30 AM', $named, self::REFUSED)]);
    }

    /**
     * @return array<string, array{array<string, string|null>, string}>
     */
    public static function departuresWithoutATrip(): array
    {
        return [
            'planned' => [['scheduled_departure_at' => '2026-06-02 13:00:00', 'started_at' => '2026-06-02 13:05:00'], 'June 2 at 9:00 AM'],
            'only started' => [['scheduled_departure_at' => null, 'started_at' => '2026-06-02 13:05:00'], 'June 2 at 9:05 AM'],
            'neither' => [['scheduled_departure_at' => null, 'created_at' => '2026-06-02 13:10:00'], 'June 2 at 9:10 AM'],
        ];
    }

    #[TestWith(['en-CA', 'Guests are on board 2 voyages, the first on June 1 at 10:30 AM. In “Voyages”, mark their arrival, or delete those that never left. Then delete the program again.'])]
    #[TestWith(['fr-CA', 'Des clients sont à bord de 2 voyages, le premier du 1er juin à 10 h 30. Dans « Voyages », marquez leur arrivée, ou supprimez ceux qui ne sont jamais partis. Supprimez ensuite le programme de nouveau.'])]
    public function test_several_departures_are_counted_and_the_earliest_is_named(string $locale, string $reason): void
    {
        $program = $this->program();
        $later = $this->departure($program, VoyageStatus::Ready, '2026-07-15 14:30:00');
        $first = $this->departure($program, VoyageStatus::Underway);
        $ticket = BookingTicket::factory()->create([
            'booking_id' => Booking::factory()->forTrip($first->trip)->create()->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($program)->create()->getKey(),
        ]);
        // Two devices boarded the same guest.
        Passenger::factory()->count(2)->forVoyage($first)->create([
            'booking_id' => $ticket->booking_id,
            'booking_ticket_id' => $ticket->getKey(),
        ]);
        Passenger::factory()->forVoyage($later)->create();

        $this->deleteProgram($program, $locale)->assertJsonPath('results.0.errors.program', [$reason]);
    }

    public function test_the_reason_is_in_french_for_one_departure(): void
    {
        $program = $this->program();
        Passenger::factory()->forVoyage($this->departure($program, VoyageStatus::Underway))->create();

        $this->deleteProgram($program, 'fr-CA')->assertJsonPath('results.0.errors.program', [
            "Des clients sont à bord du voyage du 1er juin à 10 h 30. Dans « Voyages », marquez son arrivée, ou supprimez-le s'il n'est jamais parti. Supprimez ensuite le programme de nouveau.",
        ]);
    }

    public function test_an_administrator_learns_nothing_about_who_is_on_board(): void
    {
        $program = $this->program();
        Passenger::factory()->forVoyage($this->departure($program, VoyageStatus::Underway))->create();
        $program->users()->updateExistingPivot($this->owner, ['role' => ProgramRole::Admin->value]);

        $this->deleteProgram($program)->assertJsonPath('results.0.errors', ['program' => ['Only the owner of the program can delete it.']]);

        $this->assertModelExists($program);
    }

    /**
     * The device was offline: it boards guests and adds rows after the owner deleted it.
     *
     * @param  callable(Voyage): list<array<string, mixed>>  $action
     */
    #[DataProvider('actionsAfterTheDeletion')]
    public function test_what_arrives_after_the_deletion_is_refused_because_the_program_was_deleted(callable $action): void
    {
        $program = $this->program();
        $voyage = $this->departure($program, VoyageStatus::Ready);
        $entries = array_map(static fn (array $entry): array => [...$entry, 'tx_id' => 1], $action($voyage));
        $this->deleteProgram($program);

        foreach (['en-CA' => self::DELETED, 'fr-CA' => "Ce programme a été supprimé. Ce changement n'a pas pu être enregistré."] as $locale => $reason) {
            $this->upload($entries, $locale)
                ->assertJsonPath('results.*.status', array_fill(0, count($entries), 'rejected'))
                ->assertJsonPath('results.*.errors', array_fill(0, count($entries), ['program' => [$reason]]));
        }

        $this->assertDatabaseEmpty('passengers');
    }

    /**
     * @return array<string, array{callable(Voyage): list<array<string, mixed>>}>
     */
    public static function actionsAfterTheDeletion(): array
    {
        $boarding = static fn (Voyage $voyage): array => [
            'op' => 'PUT', 'type' => 'passengers', 'id' => (string) Str::ulid(),
            'data' => ['voyage_id' => $voyage->getKey(), 'name' => 'Sam', 'program_id' => $voyage->program_id],
        ];

        return [
            'a guest boards' => [static fn (Voyage $voyage): array => [$boarding($voyage)]],
            'the first guest boards' => [static fn (Voyage $voyage): array => [
                ['op' => 'PUT', 'type' => 'voyages', 'id' => $voyage->trip_id, 'data' => [
                    'program_id' => $voyage->program_id, 'trip_id' => $voyage->trip_id, 'water_route_id' => $voyage->water_route_id, 'status' => 'ready',
                ]],
                $boarding($voyage),
            ]],
            'a boat is added' => [static fn (Voyage $voyage): array => [
                ['op' => 'PUT', 'type' => 'boats', 'id' => (string) Str::ulid(), 'data' => ['program_id' => $voyage->program_id, 'name' => 'Rabaska', 'capacity' => 10]],
            ]],
        ];
    }

    /**
     * None of their data tells the program: the device names it beside them. An app not updated yet names nothing.
     *
     * @param  callable(Voyage): array<string, mixed>  $change
     */
    #[DataProvider('changesWithoutAProgram')]
    public function test_a_change_is_refused_because_its_program_was_deleted_only_when_the_device_names_it(callable $change, string $ownReason): void
    {
        $program = $this->program();
        $entry = $change($this->departure($program, VoyageStatus::Ready));
        $this->deleteProgram($program);

        $this->upload([[...$entry, 'program_id' => $program->getKey()]])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['program' => [self::DELETED]]);

        foreach ([[], ['program_id' => null], ['program_id' => 'x'], ['program_id' => [$program->getKey()]]] as $named) {
            $this->upload([[...$entry, ...$named]])
                ->assertJsonPath('results.0.status', 'rejected')
                ->assertJsonMissingPath('results.0.errors.program')
                ->assertJsonStructure(['results' => [['errors' => [$ownReason]]]]);
        }
    }

    /**
     * @return array<string, array{callable(Voyage): array<string, mixed>, string}>
     */
    public static function changesWithoutAProgram(): array
    {
        return [
            'a slot of a template day' => [static fn (Voyage $voyage): array => [
                'op' => 'PUT', 'type' => 'template_day_slots', 'id' => (string) Str::ulid(),
                'data' => [
                    'template_day_id' => TemplateDay::factory()->create(['program_id' => $voyage->program_id])->getKey(),
                    'product_id' => $voyage->trip->product_id,
                    'departure_time' => '10:00',
                    'sort_order' => 0,
                ],
            ], 'template_day_id'],
            'a ticket added to a booking' => [static fn (Voyage $voyage): array => [
                'op' => 'PUT', 'type' => 'booking_tickets', 'id' => (string) Str::ulid(),
                'data' => [
                    'booking_id' => Booking::factory()->forTrip($voyage->trip)->create()->getKey(),
                    'ticket_type_id' => TicketType::factory()->forProgram($voyage->program)->create()->getKey(),
                    'name' => 'Sam',
                ],
            ], 'booking_id'],
            'a change of a boat' => [static fn (Voyage $voyage): array => [
                'op' => 'PATCH', 'type' => 'boats', 'id' => Boat::factory()->create(['program_id' => $voyage->program_id])->getKey(),
                'data' => ['name' => 'Rabaska'],
            ], 'row'],
        ];
    }

    /**
     * The program that a device names only words a refusal: the row tells which one it is in.
     */
    public function test_naming_another_program_gives_no_right_and_takes_none(): void
    {
        $mine = Boat::factory()->create(['program_id' => $this->program()->getKey()]);
        $foreign = Boat::factory()->create(['program_id' => Program::factory()->withOwner(User::factory()->create())->create()->getKey()]);
        $rename = static fn (Boat $boat, Boat $named): array => [
            'op' => 'PATCH', 'type' => 'boats', 'id' => $boat->getKey(), 'program_id' => $named->program_id, 'data' => ['name' => 'Rabaska'],
        ];

        $this->upload([$rename($foreign, $mine), $rename($mine, $foreign)])
            ->assertJsonPath('results.*.status', ['rejected', 'applied'])
            ->assertJsonPath('results.0.errors', ['authorization' => ['This action is unauthorized.']]);

        $this->assertSame('Rabaska', $mine->refresh()->name);
        $this->assertNotSame('Rabaska', $foreign->refresh()->name);
    }

    public function test_what_arrives_after_a_deletion_that_no_device_sent_has_the_same_reason(): void
    {
        $program = $this->program();
        DB::table('programs')->where('id', $program->getKey())->delete();

        $this->upload([['op' => 'PUT', 'type' => 'boats', 'id' => (string) Str::ulid(), 'data' => ['program_id' => $program->getKey(), 'name' => 'Rabaska', 'capacity' => 10]]])
            ->assertJsonPath('results.0.errors', ['program' => [self::DELETED]]);
    }

    /**
     * Without the number of the change, nothing tells that the creation was received before the deletion.
     */
    #[TestWith(['PUT'])]
    #[TestWith(['PATCH'])]
    public function test_a_deleted_program_does_not_come_back(string $op): void
    {
        $program = $this->program();
        $this->deleteProgram($program);

        $this->upload([['op' => $op, 'type' => 'programs', 'id' => $program->getKey(), 'data' => ['name' => 'Dockside']]])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['program' => [self::DELETED]]);

        $this->assertModelMissing($program);
    }

    public function test_staff_who_deleted_the_program_that_they_had_created_read_nothing_when_all_is_sent_again(): void
    {
        $id = (string) Str::ulid();

        foreach (range(1, 2) as $_) {
            $this->upload([
                ['op' => 'PUT', 'type' => 'programs', 'id' => $id, 'data' => ['name' => 'Dockside']],
                ['op' => 'DELETE', 'type' => 'programs', 'id' => $id],
            ])->assertJsonPath('results.*.status', ['applied', 'applied']);
        }

        $this->assertDatabaseMissing('programs', ['id' => $id]);
    }

    public function test_a_refusal_in_a_program_that_still_exists_keeps_its_reason(): void
    {
        $voyage = $this->departure($this->program(), VoyageStatus::Ready);

        $this->upload([[
            'op' => 'PUT', 'type' => 'passengers', 'id' => (string) Str::ulid(),
            'data' => ['voyage_id' => $voyage->getKey(), 'name' => '', 'program_id' => $voyage->program_id],
        ]])->assertJsonPath('results.0.status', 'rejected')->assertJsonMissingPath('results.0.errors.program');
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function program(array $attributes = []): Program
    {
        return Program::factory()->withOwner($this->owner)->create(['timezone' => 'America/Toronto', ...$attributes]);
    }

    private function departure(Program $program, VoyageStatus $status, string $scheduledAt = '2026-06-01 14:30:00'): Voyage
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create(['scheduled_departure_at' => $scheduledAt]);

        return Voyage::factory()->forTrip($trip)->create(['status' => $status]);
    }

    /**
     * @param  array<string, string|null>  $attributes
     */
    private function booking(Program $program, string $departureAt, ?VoyageStatus $status = null, array $attributes = []): Booking
    {
        $trip = $status === null
            ? Trip::factory()->withWaterRoute()->forProgram($program)->create(['scheduled_departure_at' => $departureAt])
            : $this->departure($program, $status, $departureAt)->trip;

        return tap(Booking::factory()->forTrip($trip)->create(), static fn (Booking $booking) => $booking->forceFill($attributes)->save());
    }

    private function deleteProgram(Program $program, string $locale = 'en-CA'): TestResponse
    {
        return $this->upload([['op' => 'DELETE', 'type' => 'programs', 'id' => $program->getKey()]], $locale);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud, string $locale = 'en-CA'): TestResponse
    {
        return $this->actingAs($this->owner)
            ->withHeader('Accept-Language', $locale)
            ->postJson('/api/powersync/upload', ['crud' => $crud])
            ->assertOk();
    }
}
