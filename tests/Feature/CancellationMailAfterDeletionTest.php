<?php

namespace Tests\Feature;

use App\Actions\CancelPublicBookingAction;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use Illuminate\Console\Scheduling\Event as ScheduledEvent;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use ReflectionProperty;
use RuntimeException;
use Symfony\Component\Mime\Email;
use Tests\TestCase;

/**
 * An email waits in a real queue, as when the mail server is slow, while staff delete the program.
 */
class CancellationMailAfterDeletionTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    private Booking $booking;

    private Voyage $voyage;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo('2026-12-20T12:00:00Z');
        config(['queue.default' => 'database']);

        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create([
            'name' => 'Harbor Tours', 'slug' => 'harbor-tours', 'is_active' => true, 'end_date' => '2027-06-01',
            'timezone' => 'America/Toronto', 'email_signature' => '418 555-0199',
        ]);
        $trip = $this->trip('2026-12-24T16:15:00Z');
        $this->trip('2026-12-26T16:15:00Z');
        $this->voyage = Voyage::factory()->forTrip($trip)->create(['status' => VoyageStatus::Ready]);
        $this->booking = Booking::factory()->forTrip($trip)->create([
            'contact_name' => 'Marie', 'contact_email' => 'marie@example.com', 'contact_locale' => 'fr',
        ]);
        BookingTicket::factory()->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create(['title' => 'Adulte'])->getKey(),
        ]);
    }

    /**
     * @param  callable(self): mixed  $cancel
     * @param  list<string>  $expected
     */
    #[DataProvider('cancellations')]
    public function test_a_guest_still_learns_that_they_are_cancelled(callable $cancel, string $subject, array $expected): void
    {
        $cancel($this);
        $this->upload($this->deletion());
        $this->assertDatabaseCount('bookings', 0);

        $this->work();

        $mail = $this->sentMails()->sole();
        $this->assertSame('marie@example.com', $mail->getTo()[0]->getAddress());
        $this->assertSame($subject, $mail->getSubject());
        foreach ([...$expected, 'Marie', $this->booking->getKey(), 'jeudi 24 décembre 2026 à 11:15', 'Adulte', '418 555-0199'] as $part) {
            $this->assertStringContainsString($part, (string) $mail->getTextBody());
        }
        // Its page is gone.
        $this->assertStringNotContainsString('harbor-tours', (string) $mail->getHtmlBody());
        $this->assertStringContainsString('METHOD:CANCEL', $mail->getAttachments()[0]->getBody());
        $this->assertDatabaseCount('jobs', 0);
    }

    /**
     * @return array<string, array{callable(self): mixed, string, list<string>}>
     */
    public static function cancellations(): array
    {
        $trip = 'Votre sortie du 24 décembre à 11 h 15 est annulée';

        return [
            'staff cancelled the trip' => [static fn (self $test) => $test->upload($test->tripCancellation()), $trip, ['Motif : Vent', 'Voir les autres sorties']],
            'staff cancelled the booking' => [
                static fn (self $test) => $test->upload($test->bookingCancellation()),
                'Votre réservation du 24 décembre à 11 h 15 est annulée',
                ["L'équipe de Harbor Tours a annulé votre réservation."],
            ],
            'the guest cancelled' => [
                static function (self $test): void {
                    $test->voyage->update(['status' => VoyageStatus::Draft]);
                    app(CancelPublicBookingAction::class)->cancelBooking($test->booking, 'booking');
                },
                'Annulation confirmée — Harbor Tours',
                ['Votre réservation pour Harbor Tours a été annulée.'],
            ],
        ];
    }

    /**
     * A device back from offline sends both at once.
     *
     * @param  array<string, mixed>  $device
     */
    #[TestWith([[]], 'an app not updated yet')]
    #[TestWith([['client_id' => 'phone']], 'a device that numbers its changes')]
    public function test_a_booking_cancelled_in_the_same_upload_as_the_deletion_is_told_once(array $device): void
    {
        $this->actingAs($this->staff)->postJson('/api/powersync/upload', [...$device, 'crud' => [
            ['op_id' => 1, ...$this->bookingCancellation()],
            ['op_id' => 2, ...$this->deletion()],
        ]])->assertOk()->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->work();

        $this->assertSame('Votre réservation du 24 décembre à 11 h 15 est annulée', $this->sentMails()->sole()->getSubject());
    }

    /**
     * The guests of an upload are told at its end. The server stops before, and another device deletes the program.
     */
    public function test_a_guest_whose_upload_never_ended_is_told_by_the_deletion(): void
    {
        $upload = fn () => $this->actingAs($this->staff)->postJson('/api/powersync/upload', [
            'client_id' => 'phone', 'crud' => [['op_id' => 1, ...$this->bookingCancellation()]],
        ]);
        $isStopped = true;
        DB::connection()->beforeExecuting(function (string $query) use (&$isStopped): void {
            if ($isStopped && str_contains($query, 'upload_journal') && str_contains($query, 'for update')) {
                throw new RuntimeException('Server stopped.');
            }
        });
        $upload()->assertInternalServerError();
        $isStopped = false;

        $this->upload($this->deletion());
        $upload()->assertOk()->assertJsonPath('results.0.status', 'applied');
        $this->work();

        $this->assertStringContainsString('est annulée', $this->sentMails()->sole()->getSubject());
    }

    public function test_the_other_emails_of_a_deleted_booking_are_dropped(): void
    {
        $this->upload(['op' => 'PATCH', 'type' => 'bookings', 'id' => $this->booking->getKey(), 'data' => ['contact_name' => 'Marie-Eve']]);
        $this->assertDatabaseCount('jobs', 1);
        $this->program->delete();

        $this->work();

        $this->assertCount(0, $this->sentMails());
        $this->assertDatabaseCount('failed_jobs', 0);
    }

    public function test_the_email_of_a_booking_that_is_still_there_reads_it_when_it_leaves(): void
    {
        $this->upload($this->tripCancellation());
        $this->booking->newQuery()->withTrashed()->whereKey($this->booking->getKey())->update(['contact_name' => 'Marie-Eve']);

        $this->work();

        $this->assertStringContainsString('Marie-Eve', (string) $this->sentMails()->sole()->getTextBody());
        $this->assertDatabaseCount('jobs', 0);
    }

    /**
     * It is not encrypted, and has the booking alone: serialization leaves out a letter that is null.
     */
    #[TestWith([false, 1], 'its booking is there')]
    #[TestWith([true, 0], 'its booking is deleted')]
    public function test_a_job_queued_before_letters_existed_still_runs(bool $isDeleted, int $emails): void
    {
        $this->upload($this->tripCancellation());
        $payload = json_decode((string) DB::table('jobs')->value('payload'), true);
        $job = unserialize(Crypt::decrypt($payload['data']['command']));
        (new ReflectionProperty($job->notification, 'letter'))->setValue($job->notification, null);
        $job->shouldBeEncrypted = false;
        $payload['data']['command'] = serialize($job);
        $this->assertStringNotContainsString('letter', $payload['data']['command']);
        DB::table('jobs')->update(['payload' => json_encode($payload)]);
        if ($isDeleted) {
            $this->upload($this->deletion());
        }

        $this->work();

        $this->assertCount($emails, $this->sentMails());
        $this->assertDatabaseCount('jobs', 0);
        $this->assertDatabaseCount('failed_jobs', 0);
    }

    public function test_an_email_that_never_leaves_names_nobody_in_clear_and_goes_after_a_week(): void
    {
        $this->upload($this->tripCancellation());
        $this->upload($this->deletion());
        $this->assertStringNotContainsStringIgnoringCase('marie', DB::table('jobs')->value('payload'));
        Mail::extend('down', static fn () => throw new RuntimeException('The mail server is down.'));
        config(['mail.mailers.down' => ['transport' => 'down'], 'mail.default' => 'down']);

        foreach (range(1, 5) as $_) {
            $this->work();
            $this->travel(2)->hours();
        }

        $this->assertDatabaseCount('failed_jobs', 1);
        $this->assertStringNotContainsStringIgnoringCase('marie', DB::table('failed_jobs')->get()->toJson());

        $prune = $this->scheduledPrune();
        Artisan::call(Str::after((string) $prune->command, "'artisan' "));
        $this->assertDatabaseCount('failed_jobs', 1);
        $this->travel(8)->days();
        Artisan::call(Str::after((string) $prune->command, "'artisan' "));
        $this->assertDatabaseCount('failed_jobs', 0);
    }

    /**
     * @return array<string, mixed>
     */
    private function tripCancellation(): array
    {
        return ['op' => 'PATCH', 'type' => 'voyages', 'id' => $this->voyage->getKey(), 'data' => ['status' => 'cancelled', 'cancellation_reason' => 'Vent']];
    }

    /**
     * @return array<string, mixed>
     */
    private function bookingCancellation(): array
    {
        return ['op' => 'PATCH', 'type' => 'bookings', 'id' => $this->booking->getKey(), 'data' => ['deleted_at' => now()->toJSON()]];
    }

    /**
     * @return array<string, mixed>
     */
    private function deletion(): array
    {
        return ['op' => 'DELETE', 'type' => 'programs', 'id' => $this->program->getKey()];
    }

    /**
     * @param  array<string, mixed>  ...$crud
     */
    private function upload(array ...$crud): void
    {
        $statuses = $this->actingAs($this->staff)->postJson('/api/powersync/upload', ['crud' => $crud])->assertOk()->json('results.*.status');

        $this->assertSame(array_fill(0, count($crud), 'applied'), $statuses);
    }

    private function work(): void
    {
        Artisan::call('queue:work', ['--stop-when-empty' => true, '--sleep' => 0, '--tries' => 3]);
    }

    private function trip(string $departure): Trip
    {
        return Trip::factory()->withWaterRoute()->forProgram($this->program)->create(['scheduled_departure_at' => $departure]);
    }

    private function scheduledPrune(): ScheduledEvent
    {
        Artisan::all(); // The schedule is filled when the console starts.

        return (new Collection($this->app->make(Schedule::class)->events()))
            ->sole(static fn (ScheduledEvent $event): bool => str_contains((string) $event->command, 'queue:prune-failed'));
    }

    /**
     * @return Collection<int, Email>
     */
    private function sentMails(): Collection
    {
        return Mail::mailer('array')->getSymfonyTransport()->messages()->map(static fn ($message) => $message->getOriginalMessage());
    }
}
