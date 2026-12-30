<?php

namespace Tests\Feature;

use App\Actions\PowerSync\ApplyBookingPowerSyncCrudAction;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingModifiedNotification;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use Laravel\Octane\Events\RequestTerminated;
use Laravel\Octane\Listeners\FlushTemporaryContainerInstances;
use PHPUnit\Framework\Attributes\TestWith;
use RuntimeException;
use Tests\Support\NumbersUploads;
use Tests\TestCase;

class PowerSyncUploadBookingModifiedNotificationTest extends TestCase
{
    use NumbersUploads;
    use RefreshDatabase;

    private User $user;

    private Program $program;

    private Booking $booking;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create();
        $this->booking = Booking::factory()
            ->forTrip(Trip::factory()->forProgram($this->program)->create())
            ->create(['contact_email' => 'guest@example.com', 'contact_name' => 'Guest']);
    }

    public function test_two_requests_of_the_same_octane_worker_send_two_emails(): void
    {
        Notification::fake();

        $this->upload($this->bookingPatch(['contact_name' => 'First change']))->assertOk();
        $this->upload($this->bookingPatch(['contact_name' => 'Second change']))->assertOk();

        $this->assertModifiedEmails([
            ['guest@example.com', 'First change'],
            ['guest@example.com', 'Second change'],
        ]);
    }

    public function test_a_batch_sends_one_email_with_its_final_state(): void
    {
        Notification::fake();
        $newTrip = Trip::factory()->forProgram($this->program)->create();

        $this->upload(
            $this->bookingPatch(['contact_name' => 'First change']),
            $this->bookingPatch(['contact_name' => 'Final name', 'contact_email' => 'new@example.com']),
            $this->bookingPatch(['trip_id' => $newTrip->getKey()]),
        )->assertOk();

        $this->assertModifiedEmails([['new@example.com', 'Final name']]);
        Notification::assertSentOnDemand(
            BookingModifiedNotification::class,
            fn (BookingModifiedNotification $notification): bool => $notification->booking->trip?->is($newTrip) === true,
        );
    }

    public function test_the_email_compares_the_first_and_the_last_state_of_the_batch(): void
    {
        $this->useKnownTrip();
        [$first, $second] = $this->addTickets(2);
        $middleTrip = $this->tripAt('2027-06-02 14:00:00');
        $lastTrip = $this->tripAt('2027-06-03 14:00:00');

        $this->upload(
            ['op' => 'DELETE', 'type' => 'booking_tickets', 'id' => $first->getKey(), 'data' => null],
            $this->bookingPatch(['trip_id' => $middleTrip->getKey()]),
            $this->bookingPatch(['trip_id' => $lastTrip->getKey()]),
        )->assertOk()->assertJsonPath('results.0.status', 'applied');

        $text = $this->sentText();
        $this->assertStringContainsString('New departure: Thursday, June 3', $text);
        $this->assertStringContainsString('Previous departure: Tuesday, June 1', $text);
        $this->assertStringNotContainsString('June 2', $text);
        $this->assertStringContainsString('New tickets: 1 × ', $text);
        $this->assertStringContainsString('Previous tickets: 2 × ', $text);
    }

    /**
     * The guests of a program are told before its deletion is tried, which may be refused.
     *
     * @param  list<list<string>>  $expected  What each email says.
     */
    #[TestWith([false, [['New departure: Thursday, June 3', 'Previous departure: Tuesday, June 1']]], 'of another program')]
    #[TestWith([true, [
        ['New departure: Wednesday, June 2', 'Previous departure: Tuesday, June 1'],
        ['New departure: Thursday, June 3', 'Previous departure: Wednesday, June 2'],
    ]], 'of the same program, refused')]
    public function test_a_trip_moved_before_and_after_a_deletion_tells_its_last_time(bool $isSameProgram, array $expected): void
    {
        $this->useKnownTrip();
        $this->addTickets(1);
        $trip = $this->booking->trip()->sole();
        Passenger::factory()->forVoyage(Voyage::factory()->forTrip($this->tripAt('2027-05-01 14:00:00'))->create(['status' => VoyageStatus::Underway]))->create();
        $deleted = $isSameProgram ? $this->program : Program::factory()->withOwner($this->user)->create();
        $move = fn (string $departure): array => $this->numbered([
            'op' => 'PATCH', 'type' => 'trips', 'id' => $trip->getKey(), 'data' => ['scheduled_departure_at' => $departure],
        ]);

        $this->upload(
            $move('2027-06-02T14:00:00.000Z'),
            $this->numbered(['op' => 'DELETE', 'type' => 'programs', 'id' => $deleted->getKey(), 'data' => null]),
            $move('2027-06-03T14:00:00.000Z'),
        )->assertOk()->assertJsonPath('results.*.status', ['applied', $isSameProgram ? 'rejected' : 'applied', 'applied']);

        $texts = Mail::mailer()->getSymfonyTransport()->messages()->map(static fn ($message): string => (string) $message->getOriginalMessage()->getTextBody());
        $this->assertCount(count($expected), $texts);
        foreach ($expected as $index => $parts) {
            foreach ($parts as $part) {
                $this->assertStringContainsString($part, $texts[$index]);
            }
        }
    }

    public function test_a_change_undone_in_the_batch_shows_no_difference(): void
    {
        $this->useKnownTrip();
        $this->addTickets(1);
        $otherTrip = $this->tripAt('2027-06-02 14:00:00');

        $this->upload(
            $this->bookingPatch(['trip_id' => $otherTrip->getKey()]),
            $this->bookingPatch(['trip_id' => $this->booking->trip_id]),
        )->assertOk();

        $text = $this->sentText();
        $this->assertStringContainsString('Departure: Tuesday, June 1', $text);
        $this->assertDoesNotMatchRegularExpression('/Previous|New /', $text);
    }

    public function test_a_booking_created_in_the_batch_shows_no_difference(): void
    {
        $firstTrip = $this->tripAt('2027-06-01 14:00:00');
        $lastTrip = $this->tripAt('2027-06-02 14:00:00');
        $id = (string) Str::ulid();

        $this->upload(
            ['op' => 'PUT', 'type' => 'bookings', 'id' => $id, 'data' => [
                'program_id' => $this->program->getKey(),
                'trip_id' => $firstTrip->getKey(),
                'contact_name' => 'New guest',
                'contact_email' => 'new@example.com',
                'contact_phone' => null,
            ]],
            ['op' => 'PATCH', 'type' => 'bookings', 'id' => $id, 'data' => ['trip_id' => $lastTrip->getKey()]],
        )->assertOk()->assertJsonPath('results.0.status', 'applied')->assertJsonPath('results.1.status', 'applied');

        $text = $this->sentText();
        $this->assertStringContainsString('Départ : mercredi 2 juin', $text);
        $this->assertStringNotContainsString('Ancien', $text);
    }

    public function test_a_booking_cancelled_later_in_the_batch_sends_no_modified_email(): void
    {
        Notification::fake();

        $this->upload(
            $this->bookingPatch(['contact_name' => 'First change']),
            $this->bookingPatch(['deleted_at' => now()->toIso8601String()]),
        )->assertOk();

        $this->assertModifiedEmails([]);
    }

    public function test_a_rolled_back_change_does_not_hold_back_the_email_of_the_next_one(): void
    {
        Notification::fake();
        $this->afterApplyingBooking(function (PowerSyncCrudEntryData $entry): void {
            if (($entry->data['contact_name'] ?? null) === 'Refused') {
                throw ValidationException::withMessages(['data' => 'Refused.']);
            }
        });

        $this->upload($this->bookingPatch(['contact_name' => 'Refused']))
            ->assertOk()
            ->assertJsonPath('results.0.status', 'rejected');
        $this->assertModifiedEmails([]);

        $this->upload(
            $this->bookingPatch(['contact_name' => 'Refused']),
            $this->bookingPatch(['contact_name' => 'Accepted']),
        )
            ->assertOk()
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.1.status', 'applied');
        $this->assertModifiedEmails([['guest@example.com', 'Accepted']]);
    }

    public function test_a_failed_batch_sends_the_email_of_its_applied_changes_once_despite_the_replay(): void
    {
        Notification::fake();
        Exceptions::fake();
        $otherBooking = Booking::factory()
            ->forTrip($this->booking->trip)
            ->create(['contact_email' => 'other@example.com', 'contact_name' => 'Other']);
        $attempts = 0;
        $this->afterApplyingBooking(function (PowerSyncCrudEntryData $entry) use ($otherBooking, &$attempts): void {
            if ($entry->id === $otherBooking->getKey() && ++$attempts === 1) {
                throw new RuntimeException('Database down.');
            }
        });
        $batch = [
            $this->bookingPatch(['contact_name' => 'Changed']),
            $this->bookingPatch(['contact_name' => 'Other changed'], $otherBooking),
        ];

        $this->upload(...$batch)->assertInternalServerError();
        $this->assertModifiedEmails([['guest@example.com', 'Changed']]);

        $this->upload(...$batch)->assertOk();
        $this->assertModifiedEmails([
            ['guest@example.com', 'Changed'],
            ['other@example.com', 'Other changed'],
        ]);
    }

    public function test_an_email_that_cannot_be_queued_is_reported_and_the_upload_succeeds(): void
    {
        Exceptions::fake();
        Notification::shouldReceive('send')->andThrow(new RuntimeException('Queue down.'));

        $this->upload($this->bookingPatch(['contact_name' => 'Changed']))
            ->assertOk()
            ->assertJsonPath('results.0.status', 'applied');

        Exceptions::assertReported(fn (RuntimeException $exception): bool => $exception->getMessage() === 'Queue down.');
    }

    private function useKnownTrip(): void
    {
        $this->booking->update(['trip_id' => $this->tripAt('2027-06-01 14:00:00')->getKey(), 'contact_locale' => 'en']);
    }

    private function tripAt(string $departure): Trip
    {
        return Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => $departure]);
    }

    /**
     * @return array<int, BookingTicket>
     */
    private function addTickets(int $count): array
    {
        return BookingTicket::factory()->count($count)->create([
            'booking_id' => $this->booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($this->program)->create()->getKey(),
        ])->all();
    }

    private function sentText(): string
    {
        return (string) Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage()->getTextBody();
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function bookingPatch(array $data, ?Booking $booking = null): array
    {
        return $this->numbered([
            'op' => 'PATCH',
            'type' => 'bookings',
            'id' => ($booking ?? $this->booking)->getKey(),
            'data' => $data,
        ]);
    }

    /**
     * Sends the request, then cleans the container as an Octane worker does before its next request.
     *
     * @param  array<string, mixed>  ...$entries
     */
    private function upload(array ...$entries): TestResponse
    {
        $response = $this->actingAs($this->user)->postJson('/api/powersync/upload', ['client_id' => self::CLIENT_ID, 'crud' => $entries]);

        (new FlushTemporaryContainerInstances)->handle(
            new RequestTerminated($this->app, $this->app, $response->baseRequest, $response->baseResponse),
        );

        return $response;
    }

    /**
     * Runs a callback in the transaction of each booking entry, once its changes are written.
     *
     * @param  Closure(PowerSyncCrudEntryData): void  $callback
     */
    private function afterApplyingBooking(Closure $callback): void
    {
        $this->app->extend(
            ApplyBookingPowerSyncCrudAction::class,
            fn (ApplyBookingPowerSyncCrudAction $action): object => new class($action, $callback)
            {
                public function __construct(
                    private readonly ApplyBookingPowerSyncCrudAction $action,
                    private readonly Closure $callback,
                ) {}

                public function handle(PowerSyncCrudEntryData $entry, string $userId): void
                {
                    $this->action->handle($entry, $userId);
                    ($this->callback)($entry);
                }
            },
        );
    }

    /**
     * @param  list<array{0: string, 1: string}>  $expected  Address and contact name of each email, in order.
     */
    private function assertModifiedEmails(array $expected): void
    {
        $emails = [];
        Notification::sent(
            new AnonymousNotifiable,
            BookingModifiedNotification::class,
            function (BookingModifiedNotification $notification, array $channels, AnonymousNotifiable $notifiable) use (&$emails): bool {
                $emails[] = [$notifiable->routes['mail'], $notification->booking->contact_name];

                return true;
            },
        );

        $this->assertSame($expected, $emails);
    }
}
