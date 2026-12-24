<?php

namespace Tests\Feature;

use App\Actions\PowerSync\ApplyBookingPowerSyncCrudAction;
use App\Data\PowerSync\PowerSyncCrudEntryData;
use App\Models\Booking;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use App\Notifications\BookingModifiedNotification;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Notification;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use Laravel\Octane\Events\RequestTerminated;
use Laravel\Octane\Listeners\FlushTemporaryContainerInstances;
use RuntimeException;
use Tests\TestCase;

class PowerSyncUploadBookingModifiedNotificationTest extends TestCase
{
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

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function bookingPatch(array $data, ?Booking $booking = null): array
    {
        return [
            'op' => 'PATCH',
            'type' => 'bookings',
            'id' => ($booking ?? $this->booking)->getKey(),
            'data' => $data,
        ];
    }

    /**
     * Sends the request, then cleans the container as an Octane worker does before its next request.
     *
     * @param  array<string, mixed>  ...$entries
     */
    private function upload(array ...$entries): TestResponse
    {
        $response = $this->actingAs($this->user)->postJson('/api/powersync/upload', ['crud' => $entries]);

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
