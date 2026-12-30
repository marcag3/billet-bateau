<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\BoatType;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Console\Scheduling\Event as ScheduledEvent;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * The device drops a change that the server refuses. The journal keeps it whole, so that someone can do it again by hand,
 * until its program is deleted. The logs, which nobody empties, only say where to find it.
 */
class PowerSyncUploadRefusedChangeTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    /** @var list<MessageLogged> */
    private array $logged = [];

    protected function setUp(): void
    {
        parent::setUp();

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        Event::listen(function (MessageLogged $message): void {
            $this->logged[] = $message;
        });
    }

    public function test_a_refused_change_stays_whole_in_the_journal_and_the_log_only_identifies_it(): void
    {
        $entry = $this->sale();

        $this->upload([$entry])->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame([$entry], $this->keptChanges());
        $this->assertSame(['PowerSync upload entry rejected.'], array_column($this->logged, 'message'));
        $this->assertSame([
            'user_id' => $this->staff->getKey(),
            'client_id' => 'device',
            'op_id' => 1,
            'tx_id' => 7,
            'type' => 'bookings',
            'op' => 'PUT',
            'row_id' => $entry['id'],
            'program_id' => $this->program->getKey(),
        ], $this->logged[0]->context);
    }

    public function test_an_accepted_change_is_neither_kept_nor_logged(): void
    {
        $this->upload([$this->sale(['trip_id' => Trip::factory()->forProgram($this->program)->create()->getKey()])])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertSame([], $this->keptChanges());
        $this->assertSame([], $this->logged);
    }

    /**
     * Nothing tells these from a change sent before, except all that they hold.
     *
     * @param  callable(array<string, mixed>): mixed  $toSent
     */
    #[DataProvider('changesThatTheJournalCannotNumber')]
    public function test_a_refused_change_without_a_number_is_kept_once(callable $toSent, ?string $clientId = 'device'): void
    {
        $sent = $toSent($this->sale());

        foreach (range(1, 2) as $_) {
            $this->upload([$sent], $clientId)->assertJsonPath('results.0.status', 'rejected');
        }
        $this->upload(['Luc'])->assertJsonPath('results.0.status', 'rejected');

        // Without a number, nothing orders two changes of the same transaction.
        $kept = $this->keptChanges();
        $this->assertCount(2, $kept);
        $this->assertContains($sent, $kept);
        $this->assertContains('Luc', $kept);
        $this->assertStringNotContainsString('Marie', serialize(array_column($this->logged, 'context')));
    }

    /**
     * @return array<string, array{0: callable(array<string, mixed>): mixed, 1?: string|null}>
     */
    public static function changesThatTheJournalCannotNumber(): array
    {
        return [
            'an app not updated yet' => [static fn (array $sale): array => $sale, null],
            'no number' => [static fn (array $sale): array => array_diff_key($sale, ['op_id' => true])],
            'a table that is gone' => [static fn (array $sale): array => [...$sale, 'type' => 'check_ins']],
            'an operation that nobody knows' => [static fn (array $sale): array => [...$sale, 'op' => 'Marie']],
            'a name for an id' => [static fn (array $sale): array => [...$sale, 'id' => 'Marie']],
            'a text' => [static fn (): string => 'Marie'],
            'a text that jsonb refuses' => [static fn (array $sale): array => [...$sale, 'id' => "Ma\0rie"]],
        ];
    }

    public function test_every_change_of_a_refused_action_is_kept_except_whoever_boarded(): void
    {
        $trip = Trip::factory()->withWaterRoute()->forProgram($this->program)->create();
        $sale = $this->sale();
        $departure = ['op_id' => 2, 'tx_id' => 7, 'op' => 'PUT', 'type' => 'voyages', 'id' => $trip->getKey(), 'data' => [
            'program_id' => $this->program->getKey(), 'trip_id' => $trip->getKey(), 'water_route_id' => $trip->product->water_route_id, 'status' => 'ready',
        ]];
        $boarding = ['op_id' => 3, 'tx_id' => 7, 'op' => 'PUT', 'type' => 'passengers', 'id' => (string) Str::ulid(), 'data' => [
            'voyage_id' => $trip->getKey(), 'name' => 'Marie',
        ]];

        $this->upload([$sale, $departure, $boarding])->assertJsonPath('results.*.status', ['rejected', 'rejected', 'applied']);

        $this->assertSame([$sale, $departure], $this->keptChanges());
    }

    /**
     * Whatever deletes it: the trigger of the database empties the journal.
     *
     * @param  callable(array<string, mixed>, string): array<string, mixed>  $toSent
     */
    #[DataProvider('changesOfAProgram')]
    public function test_a_refused_change_goes_with_its_program(callable $toSent, ?string $clientId = 'device'): void
    {
        $sent = $toSent($this->sale(), $this->program->getKey());
        $this->upload([$sent], $clientId)->assertJsonPath('results.0.status', 'rejected');
        $this->assertSame([$sent], $this->keptChanges());

        DB::delete('DELETE FROM programs WHERE id = ?', [$this->program->getKey()]);

        $this->assertSame([], $this->keptChanges());
        $this->assertStringNotContainsString('Marie', DB::table('upload_journal')->get()->toJson());
    }

    /**
     * What arrives once the program is deleted would never go.
     *
     * @param  callable(array<string, mixed>, string): array<string, mixed>  $toSent
     */
    #[DataProvider('changesOfAProgram')]
    public function test_a_change_that_arrives_after_the_deletion_of_its_program_is_not_kept(callable $toSent, ?string $clientId = 'device'): void
    {
        $this->program->delete();

        $this->upload([$toSent($this->sale(), $this->program->getKey())], $clientId)->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame([], $this->keptChanges());
        $this->assertStringNotContainsString('Marie', DB::table('upload_journal')->get()->toJson());
    }

    /**
     * The server knows better than the device which program the row is in.
     */
    public function test_an_invalid_change_of_a_program_that_is_there_is_kept_whatever_program_it_names(): void
    {
        $deleted = Program::factory()->withOwner($this->staff)->create();
        $deleted->delete();
        $boat = Boat::factory()->forBoatType(BoatType::factory()->create(['program_id' => $this->program->getKey()]))->create();
        $change = ['op_id' => 1, 'op' => 'PATCH', 'type' => 'boats', 'id' => $boat->getKey(), 'data' => ['name' => ''], 'program_id' => $deleted->getKey()];

        $errors = $this->upload([$change])->assertJsonPath('results.0.status', 'rejected')->json('results.0.errors');

        $this->assertArrayNotHasKey('program', $errors);
        $this->assertCount(1, $this->keptChanges());
        $this->program->delete();
        $this->assertSame([], $this->keptChanges());
    }

    /**
     * @return array<string, array{0: callable(array<string, mixed>, string): array<string, mixed>, 1?: string|null}>
     */
    public static function changesOfAProgram(): array
    {
        return [
            'a sale' => [static fn (array $sale): array => $sale],
            'a sale of an app not updated yet' => [static fn (array $sale): array => $sale, null],
            'a table that is gone' => [static fn (array $sale, string $programId): array => [...$sale, 'type' => 'check_ins', 'data' => ['name' => 'Marie'], 'program_id' => $programId]],
            'a ticket of a booking that is gone' => [static fn (array $sale, string $programId): array => [
                ...$sale, 'type' => 'booking_tickets', 'data' => ['booking_id' => (string) Str::ulid(), 'name' => 'Marie'], 'program_id' => $programId,
            ]],
        ];
    }

    /**
     * No deletion of a program can empty it.
     */
    public function test_a_refused_change_whose_program_nobody_knows_goes_after_ninety_days(): void
    {
        $unknown = ['op_id' => 2, 'op' => 'PUT', 'type' => 'booking_tickets', 'id' => (string) Str::ulid(), 'data' => ['name' => 'Marie']];
        $this->upload([$this->sale(), $unknown])->assertJsonPath('results.*.status', ['rejected', 'rejected']);
        $this->travel(89)->days();
        $prune = $this->scheduledPrune();

        Artisan::call(Str::after((string) $prune->command, "'artisan' "));
        $this->assertCount(2, $this->keptChanges());

        $this->travel(2)->days();
        Artisan::call(Str::after((string) $prune->command, "'artisan' "));

        $this->assertSame([$this->sale()['data']['contact_name']], array_column(array_column($this->keptChanges(), 'data'), 'contact_name'));
        $this->assertDatabaseHas('upload_journal', ['op_id' => 2, 'status' => 'rejected', 'errors' => null, 'refused_change' => null]);
        // Sent again very late, it still gets its answer.
        $this->upload([$unknown])->assertJsonPath('results.0.status', 'rejected');
    }

    /**
     * PostgreSQL quotes the whole row, and Laravel the values of the query.
     */
    public function test_a_refusal_of_the_database_is_reported_without_what_the_change_holds(): void
    {
        DB::statement("ALTER TABLE bookings ADD CONSTRAINT no_marie CHECK (contact_name <> 'Marie')");
        $sale = $this->sale(['trip_id' => Trip::factory()->forProgram($this->program)->create()->getKey()]);

        $this->upload([$sale])->assertJsonPath('results.0.errors', ['error' => ['This change could not be saved.']]);

        $this->assertSame([$sale], $this->keptChanges());
        $report = (string) $this->logged[0]->context['exception'];
        $this->assertStringContainsString('no_marie', $report);
        $this->assertStringContainsString('insert into "bookings"', $report);
        $this->assertStringContainsString('ApplyBookingPowerSyncCrudAction.php', $report);
        $this->assertStringNotContainsString('Marie', $report);
        $this->assertStringNotContainsString('marie@example.com', $report);
    }

    /**
     * @param  callable(): mixed  $query
     */
    #[DataProvider('queriesThatQuoteAGuest')]
    public function test_any_failed_query_is_reported_without_what_the_database_quotes(callable $query, string $reason): void
    {
        Customer::factory()->create(['email' => 'marie@example.com']);

        try {
            DB::transaction(static fn () => $query());
            $this->fail('The query went through.');
        } catch (QueryException $exception) {
            report($exception);
        }

        $report = (string) $this->logged[0]->context['exception'];
        $this->assertStringContainsString($reason, $report);
        $this->assertStringContainsString('PowerSyncUploadRefusedChangeTest.php', $report);
        $this->assertStringNotContainsStringIgnoringCase('marie@', $report);
        $this->assertStringNotContainsString('Failing row', $report);
    }

    /**
     * @return array<string, array{callable(): mixed, string}>
     */
    public static function queriesThatQuoteAGuest(): array
    {
        return [
            'a key' => [static fn () => Customer::factory()->create(['email' => 'marie@example.com']), 'customers_email_unique'],
            'a row' => [static fn () => Customer::query()->update(['name' => null]), 'null value in column "name"'],
            'a value' => [static fn () => Booking::query()->where('created_at', 'marie@example.com')->get(), 'invalid input syntax for type timestamp'],
        ];
    }

    public function test_the_message_of_any_other_failed_query_leaves_its_values_out(): void
    {
        $this->expectException(QueryException::class);
        $this->expectExceptionMessageMatches('/^(?!.*marie@example\.com).*contact_email = \?/s');

        Booking::query()->whereRaw('contact_email = ? and nothing', ['marie@example.com'])->get();
    }

    /**
     * Refused, as its trip does not exist.
     *
     * @param  array<string, string>  $data
     * @return array<string, mixed>
     */
    private function sale(array $data = []): array
    {
        return ['op_id' => 1, 'tx_id' => 7, 'op' => 'PUT', 'type' => 'bookings', 'id' => (string) Str::ulid(), 'data' => [
            'program_id' => $this->program->getKey(),
            'trip_id' => (string) Str::ulid(),
            'contact_name' => 'Marie',
            'contact_email' => 'marie@example.com',
            ...$data,
        ]];
    }

    /**
     * @return list<mixed>
     */
    private function keptChanges(): array
    {
        return DB::table('upload_journal')->whereNotNull('refused_change')->orderBy('op_id')->orderBy('created_at')->orderBy('user_id')->pluck('refused_change')
            ->map(static fn (string $change): mixed => json_decode($change, true, flags: JSON_THROW_ON_ERROR))
            ->all();
    }

    private function scheduledPrune(): ScheduledEvent
    {
        Artisan::all(); // The schedule is filled when the console starts.

        return (new Collection($this->app->make(Schedule::class)->events()))
            ->sole(static fn (ScheduledEvent $event): bool => str_contains((string) $event->command, 'powersync:prune-journal'));
    }

    /**
     * @param  list<mixed>  $crud
     */
    private function upload(array $crud, ?string $clientId = 'device'): TestResponse
    {
        return $this->actingAs($this->staff)->postJson('/api/powersync/upload', ['client_id' => $clientId, 'crud' => $crud])->assertOk();
    }
}
