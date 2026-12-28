<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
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
use App\Notifications\BookingModifiedNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

/**
 * What the journal takes for the same change, and what it does when something goes wrong. That a change sent again changes
 * nothing is in {@see PowerSyncUploadReplayTest}.
 */
class PowerSyncUploadJournalTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    private Boat $boat;

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        $this->boat = Boat::factory()->create(['program_id' => $this->program->getKey(), 'name' => 'Rabaska']);
    }

    public function test_the_number_of_another_device_hides_nothing(): void
    {
        $this->upload([$this->rename('Canoe')], clientId: 'phone');
        $this->upload([$this->rename('Rabaska')], clientId: 'tablet');
        $this->upload([$this->rename('Canoe')], clientId: 'phone');

        $this->assertBoatIs('Rabaska');
    }

    public function test_the_number_of_another_user_of_the_device_hides_nothing(): void
    {
        $this->upload([$this->rename('Canoe')]);
        $this->boat->update(['name' => 'Rabaska']);
        $this->staff = User::factory()->create();
        $this->program->users()->attach($this->staff, ['role' => 'admin']);

        $this->upload([$this->rename('Canoe')]);

        $this->assertBoatIs('Canoe');
    }

    /**
     * Such as a device restored from a backup, which counts again from an older number.
     *
     * @param  array<string, mixed>  $other
     */
    #[DataProvider('otherChanges')]
    public function test_a_number_used_for_another_change_loses_neither_and_is_logged(array $other): void
    {
        $log = Log::spy();
        $first = $this->rename('Canoe');
        $other = [...$first, 'id' => Boat::factory()->create(['program_id' => $this->program->getKey()])->getKey(), ...$other];

        if (isset($other['data'])) {
            $other['id'] = $first['id'];
        }

        $this->upload([$first])->assertJsonPath('results.0.status', 'applied');
        $log->shouldNotHaveReceived('error');
        $this->upload([$other])->assertJsonPath('results.0.status', 'applied');

        $log->shouldHaveReceived('error')->once();
        $isDeleted = $other['op'] === 'DELETE';
        $this->assertDatabaseHas('boats', ['id' => $first['id'], 'name' => $isDeleted ? 'Canoe' : $other['data']['name']]);
        $isDeleted && $this->assertDatabaseMissing('boats', ['id' => $other['id']]);

        // Both are known from now on.
        $this->upload([$first]);
        $this->assertDatabaseCount('upload_journal', 2);
        $log->shouldHaveReceived('error')->once();
    }

    /**
     * @return array<string, array{array<string, mixed>}>
     */
    public static function otherChanges(): array
    {
        return [
            'another row and operation' => [['op' => 'DELETE', 'data' => null]],
            'other values for the same row' => [['data' => ['name' => 'Kayak']]],
        ];
    }

    /**
     * @param  array<string, mixed>  $sent
     */
    #[DataProvider('uploadsWithoutProtection')]
    public function test_an_upload_that_does_not_say_who_numbered_it_is_applied_each_time(array $sent): void
    {
        $crud = [[...$this->rename('Canoe'), ...array_intersect_key($sent, ['op_id' => true])]];

        foreach (range(1, 2) as $_) {
            $this->boat->update(['name' => 'Rabaska']);

            $this->actingAs($this->staff)
                ->postJson('/api/powersync/upload', ['client_id' => 'device', ...$sent, 'crud' => $crud])
                ->assertOk()
                ->assertJsonPath('results.0.status', 'applied');

            $this->assertBoatIs('Canoe');
        }

        $this->assertDatabaseEmpty('upload_journal');
    }

    /**
     * @return array<string, array{array<string, mixed>}>
     */
    public static function uploadsWithoutProtection(): array
    {
        return [
            'an app not updated yet' => [['client_id' => null]],
            'a list for a device' => [['client_id' => ['device']]],
            'a device with a name too long' => [['client_id' => str_repeat('a', 65)]],
            'no number' => [['op_id' => null]],
            'a text for a number' => [['op_id' => '1']],
            'a number too large' => [['op_id' => 1e30]],
        ];
    }

    public function test_it_keeps_the_action_of_the_device_that_the_change_belongs_to(): void
    {
        $this->upload([[...$this->rename('Canoe'), 'tx_id' => 12]]);

        $this->assertDatabaseHas('upload_journal', [
            'user_id' => $this->staff->getKey(),
            'client_id' => 'device',
            'op_id' => 1,
            'tx_id' => 12,
            'type' => 'boats',
            'op' => 'PATCH',
            'row_id' => $this->boat->getKey(),
        ]);
    }

    public function test_a_refusal_stays_one_even_when_the_change_would_be_accepted_now(): void
    {
        $change = $this->rename('Canoe');
        $this->boat->forceDelete();
        $answer = $this->upload([$change])->assertJsonPath('results.0.status', 'rejected')->json();
        Boat::factory()->create(['id' => $change['id'], 'program_id' => $this->program->getKey(), 'name' => 'Rabaska']);

        $this->assertSame($answer, $this->upload([$change])->json());

        $this->assertBoatIs('Rabaska');
    }

    /**
     * The guest is told and staff are warned although the server stopped between the changes and the rest.
     */
    public function test_a_server_that_stops_before_the_emails_sends_them_when_the_upload_comes_back(): void
    {
        Notification::fake();
        Exceptions::fake();
        $this->travelTo('2026-07-01 15:00:00');
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create(['scheduled_departure_at' => '2026-07-01 14:00:00']);
        [$paul, $marie] = array_map(fn (string $name): Booking => $this->booking($trip, $name), ['Paul', 'Marie']);
        $crud = [
            ['op_id' => 1, 'op' => 'PATCH', 'type' => 'bookings', 'id' => $paul->getKey(), 'data' => ['contact_name' => 'Jean-Paul']],
            ['op_id' => 2, 'op' => 'PATCH', 'type' => 'bookings', 'id' => $marie->getKey(), 'data' => [
                'deleted_at' => '2026-07-01T13:30:00.000Z', 'cancelled_by' => 'staff', 'is_email_announced' => true,
            ]],
        ];
        $isStopped = true;
        DB::connection()->beforeExecuting(function (string $query) use (&$isStopped): void {
            if ($isStopped && str_contains($query, 'upload_journal') && str_contains($query, 'for update')) {
                throw new RuntimeException('Server stopped.');
            }
        });

        $this->send($crud)->assertInternalServerError();
        $this->assertDatabaseHas('bookings', ['id' => $paul->getKey(), 'contact_name' => 'Jean-Paul']);
        Notification::assertNothingSent();

        $isStopped = false;

        foreach (range(1, 2) as $_) {
            $warnings = $this->upload($crud)->json('results.*.warnings');

            $this->assertNull($warnings[0]);
            $this->assertCount(1, $warnings[1]);
            $this->assertStringContainsString('Let Marie know', $warnings[1][0]);
            Notification::assertCount(1);
            Notification::assertSentOnDemand(
                BookingModifiedNotification::class,
                static fn (BookingModifiedNotification $notification): bool => $notification->booking->contact_name === 'Jean-Paul'
                    && $notification->before?->productName === $trip->product->name,
            );
        }

        $this->assertSame([null, null], DB::table('upload_journal')->pluck('follow_up')->all());
    }

    /**
     * The names of guests go with the program. The lines stay, so that nothing is applied twice.
     *
     * @param  callable(self, Program): mixed  $delete
     */
    #[DataProvider('programDeletions')]
    public function test_the_deletion_of_a_program_empties_the_text_of_its_answers_and_keeps_their_status(callable $delete): void
    {
        Notification::fake();
        $this->travelTo('2026-07-01 15:00:00');
        $otherProgram = Program::factory()->withOwner($this->staff)->create();
        [$crud, $otherCrud] = [$this->changesWithAText($this->program), $this->changesWithAText($otherProgram)];
        $statuses = [];

        foreach ($this->upload($crud)->json('results') as $position => $result) {
            $this->assertNotNull($result['errors'] ?? $result['warnings'], "The change at {$position} has no text.");
            $statuses[] = $result['status'];
        }

        $otherAnswer = $this->upload($otherCrud, clientId: 'tablet')->json();
        $this->assertStringContainsString('Marie', $this->journal('device'));
        $otherJournal = $this->journal('tablet');

        $delete($this, $this->program);

        $this->assertModelMissing($this->program);
        $this->assertStringNotContainsString('Marie', $this->journal('device'));
        $this->upload($crud)
            ->assertJsonPath('results.*.status', $statuses)
            ->assertJsonPath('results.*.errors', array_fill(0, count($crud), null))
            ->assertJsonPath('results.*.warnings', array_fill(0, count($crud), null));
        $this->assertDatabaseMissing('bookings', ['program_id' => $this->program->getKey()]);

        $this->assertSame($otherJournal, $this->journal('tablet'));
        $this->assertSame($otherAnswer, $this->upload($otherCrud, clientId: 'tablet')->json());
    }

    /**
     * @return array<string, array{callable(self, Program): mixed}>
     */
    public static function programDeletions(): array
    {
        return [
            'by the app' => [static fn (self $test, Program $program) => $test
                ->upload([['op_id' => 100, 'op' => 'DELETE', 'type' => 'programs', 'id' => $program->getKey()]])
                ->assertJsonPath('results.0.status', 'applied')],
            'by SQL' => [static fn (self $test, Program $program) => DB::delete('DELETE FROM programs WHERE id = ?', [$program->getKey()])],
        ];
    }

    public function test_an_upload_that_ends_with_the_deletion_of_its_program_leaves_no_text(): void
    {
        Notification::fake();
        $this->travelTo('2026-07-01 15:00:00');
        $crud = [
            ...$this->changesWithAText($this->program),
            ['op_id' => 100, 'op' => 'DELETE', 'type' => 'programs', 'id' => $this->program->getKey()],
        ];

        $statuses = $this->upload($crud)->assertJsonPath('results.'.(count($crud) - 1).'.status', 'applied')->json('results.*.status');

        $this->assertStringNotContainsString('Marie', $this->journal('device'));
        $this->upload($crud)
            ->assertJsonPath('results.*.status', $statuses)
            ->assertJsonPath('results.*.errors', array_fill(0, count($crud), null))
            ->assertJsonPath('results.*.warnings', array_fill(0, count($crud), null));
    }

    /**
     * The trigger `fill_program_id` of the database knows the child tables, a new one included.
     */
    public function test_a_refused_new_row_that_only_names_its_parent_is_recorded_with_its_program(): void
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create();
        $parentIds = [
            'bookings' => $this->booking($trip, 'Marie')->getKey(),
            'voyages' => Voyage::factory()->forTrip($trip)->create()->getKey(),
            'template_days' => TemplateDay::factory()->create(['program_id' => $this->program->getKey()])->getKey(),
        ];
        $children = DB::select("SELECT tgrelid::regclass::text AS name, encode(tgargs, 'escape') AS parent FROM pg_trigger WHERE tgname = 'fill_program_id'");
        $this->assertNotEmpty($children);

        foreach ($children as $opId => $child) {
            [$column, $parent] = explode('\\000', $child->parent);

            $this->upload([['op_id' => $opId, 'op' => 'PUT', 'type' => $child->name, 'id' => (string) Str::ulid(), 'data' => [$column => $parentIds[$parent]]]])
                ->assertJsonPath('results.0.status', 'rejected');
            $this->assertDatabaseHas('upload_journal', ['type' => $child->name, 'program_id' => $this->program->getKey()]);
        }
    }

    /**
     * The reason names nobody: it only tells what the device did not know.
     */
    public function test_a_change_received_after_the_deletion_of_its_program_keeps_its_reason(): void
    {
        $change = ['op_id' => 1, 'op' => 'PUT', 'type' => 'boats', 'id' => (string) Str::ulid(), 'data' => [
            'program_id' => $this->program->getKey(), 'name' => 'Canoe', 'capacity' => 4,
        ]];
        $this->program->delete();

        foreach (range(1, 2) as $_) {
            $this->upload([$change])->assertJsonPath('results.0.errors', [
                'program' => ['This program was deleted. This change could not be saved.'],
            ]);
        }
    }

    /**
     * Every way for a change to be about a program: its own row, its parent, its data, or the rest of its action. The
     * server warns about each one, or refuses it.
     *
     * @return list<array<string, mixed>>
     */
    private function changesWithAText(Program $program): array
    {
        $programId = $program->getKey();
        $trip = Trip::factory()->withWaterRoute()->forProgram($program)->create(['scheduled_departure_at' => '2026-07-01 14:00:00']);
        $cancelledTrip = Trip::factory()->withWaterRoute()->forProgram($program)->create(['scheduled_departure_at' => '2026-07-02 14:00:00']);
        $cancelledVoyage = Voyage::factory()->forTrip($cancelledTrip)->create(['status' => VoyageStatus::Cancelled]);
        $ticketType = TicketType::factory()->forProgram($program)->create();
        $cancelledWithTrip = Booking::factory()->forTrip($cancelledTrip)->create([
            'contact_name' => 'Marie',
            'deleted_at' => now(),
            'cancelled_by' => BookingCancelledBy::Staff,
            'cancelled_by_voyage_id' => $cancelledVoyage->getKey(),
        ]);
        $passenger = Passenger::factory()
            ->forVoyage(Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Completed]))
            ->create();
        $refusedBookingId = (string) Str::ulid();
        $ticket = static fn (string $bookingId): array => [
            'op' => 'PUT', 'type' => 'booking_tickets', 'id' => (string) Str::ulid(),
            'data' => ['booking_id' => $bookingId, 'ticket_type_id' => $ticketType->getKey(), 'name' => 'Marie'],
        ];

        $actions = [
            [['op' => 'PATCH', 'type' => 'programs', 'id' => $programId, 'data' => ['end_date' => '2000-01-01']]],
            [['op' => 'PUT', 'type' => 'bookings', 'id' => (string) Str::ulid(), 'data' => [
                'program_id' => $programId, 'trip_id' => $cancelledTrip->getKey(), 'contact_name' => 'Marie',
            ]]],
            [$ticket($cancelledWithTrip->getKey())],
            [
                ['op' => 'PUT', 'type' => 'bookings', 'id' => $refusedBookingId, 'data' => [
                    'program_id' => $programId, 'trip_id' => (string) Str::ulid(), 'contact_name' => 'Marie',
                ]],
                $ticket($refusedBookingId),
            ],
            [['op' => 'PATCH', 'type' => 'bookings', 'id' => $this->booking($trip, 'Marie')->getKey(), 'data' => [
                'deleted_at' => '2026-07-01T13:30:00.000Z', 'cancelled_by' => 'staff', 'is_email_announced' => true,
            ]]],
            [['op' => 'PUT', 'type' => 'passengers', 'id' => (string) Str::ulid(), 'data' => [
                'voyage_id' => $cancelledVoyage->getKey(), 'name' => 'Marie',
            ]]],
            [['op' => 'DELETE', 'type' => 'passengers', 'id' => $passenger->getKey()]],
        ];
        $crud = [];

        foreach ($actions as $txId => $action) {
            foreach ($action as $change) {
                $crud[] = [...$change, 'op_id' => count($crud) + 1, 'tx_id' => $txId];
            }
        }

        return $crud;
    }

    /**
     * All that the journal holds about a device.
     */
    private function journal(string $clientId): string
    {
        return DB::table('upload_journal')->where('client_id', $clientId)->orderBy('op_id')->get()->toJson();
    }

    private function booking(Trip $trip, string $name): Booking
    {
        $booking = Booking::factory()->forTrip($trip)->create(['contact_name' => $name, 'contact_email' => "{$name}@example.com"]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($trip->program)->create()->getKey(),
        ]);

        return $booking;
    }

    /**
     * @return array<string, mixed>
     */
    private function rename(string $name): array
    {
        return ['op_id' => 1, 'op' => 'PATCH', 'type' => 'boats', 'id' => $this->boat->getKey(), 'data' => ['name' => $name]];
    }

    private function assertBoatIs(string $name): void
    {
        $this->assertDatabaseHas('boats', ['id' => $this->boat->getKey(), 'name' => $name]);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(array $crud, string $clientId = 'device'): TestResponse
    {
        return $this->send($crud, $clientId)->assertOk();
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function send(array $crud, string $clientId = 'device'): TestResponse
    {
        return $this->actingAs($this->staff)->postJson('/api/powersync/upload', ['client_id' => $clientId, 'crud' => $crud]);
    }
}
