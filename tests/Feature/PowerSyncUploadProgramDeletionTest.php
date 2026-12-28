<?php

namespace Tests\Feature;

use App\Enums\ProgramRole;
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
use App\Models\WaterRoute;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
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

    private const string REFUSED = 'Guests are on board the departure of June 1 at 10:30 AM. In “Voyages”, mark its arrival, or delete it if it never left. Then delete the program again.';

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

    #[TestWith(['en-CA', 'Guests are on board 2 departures, the first on June 1 at 10:30 AM. In “Voyages”, mark their arrival, or delete those that never left. Then delete the program again.'])]
    #[TestWith(['fr-CA', 'Des clients sont à bord de 2 départs, le premier du 1er juin à 10 h 30. Dans « Voyages », marquez leur arrivée, ou supprimez ceux qui ne sont jamais partis. Supprimez ensuite le programme de nouveau.'])]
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
            "Des clients sont à bord du départ du 1er juin à 10 h 30. Dans « Voyages », marquez son arrivée, ou supprimez-le s'il n'est jamais parti. Supprimez ensuite le programme de nouveau.",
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
