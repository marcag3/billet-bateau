<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Notifications\BookingModifiedNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Notification;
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

    private function booking(Trip $trip, string $name): Booking
    {
        $booking = Booking::factory()->forTrip($trip)->create(['contact_name' => $name, 'contact_email' => "{$name}@example.com"]);
        BookingTicket::factory()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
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
