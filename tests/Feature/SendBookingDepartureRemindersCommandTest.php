<?php

namespace Tests\Feature;

use App\Enums\DepartureReminder;
use App\Enums\VoyageStatus;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Passenger;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingDepartureReminderNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class SendBookingDepartureRemindersCommandTest extends TestCase
{
    use RefreshDatabase;

    /** Friday 2 p.m. in Toronto (UTC-4): early reminder Wednesday at 2 p.m., morning reminder Friday at 7 a.m. */
    private const string DEPARTURE = '2026-06-19 14:00';

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelToLocal('2026-06-17 14:00');
    }

    private function local(string $dateTime): Carbon
    {
        return Carbon::parse($dateTime, 'America/Toronto')->utc();
    }

    private function travelToLocal(string $dateTime): void
    {
        $this->travelTo($this->local($dateTime));
    }

    /**
     * @return array{0: Booking, 1: string, 2: Trip, 3: TicketType}
     */
    private function createPublicBooking(
        string $departureAt = self::DEPARTURE,
        string $bookedAt = '2026-06-10 12:00',
    ): array {
        $u = User::factory()->create();
        $program = Program::factory()->withOwner($u)->create([
            'slug' => 'reminder-test',
            'name' => 'Harbor Tours',
            'email_signature' => 'The Dock Team',
            'timezone' => 'America/Toronto',
        ]);
        $trip = Trip::factory()->forProgram($program)->create([
            'scheduled_departure_at' => $this->local($departureAt),
        ]);
        $trip->product->forceFill([
            'capacity' => 10,
            'name' => 'Sunset run',
            'description' => 'Evening cruise on the harbor.',
        ])->save();
        $type = TicketType::factory()->forProgram($program)->create([
            'title' => 'Adult',
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);

        $plainToken = Str::random(64);
        $booking = Booking::query()->create([
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => 'Alex River',
            'contact_email' => 'alex@example.com',
            'contact_locale' => 'en',
            'cancel_token_hash' => hash('sha256', $plainToken),
            'cancel_token' => $plainToken,
            'created_at' => $this->local($bookedAt),
        ]);

        BookingTicket::query()->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $type->getKey(),
            'name' => 'Alex River',
            'email' => 'alex@example.com',
            'country' => 'CA',
            'custom_fields' => [],
        ]);

        return [$booking, $plainToken, $trip, $type];
    }

    /**
     * Like the ones that devices upload: without a token nor a language, and dated by the server.
     */
    private function createStaffBooking(string $receivedAt = '2026-06-10 12:00'): Booking
    {
        [$booking] = $this->createPublicBooking(bookedAt: $receivedAt);
        $booking->update(['cancel_token_hash' => null, 'cancel_token' => null, 'contact_locale' => null]);

        return $booking;
    }

    /**
     * Runs the command at each local time and returns the reminders sent, in order.
     *
     * @param  list<string>  $localTimes
     * @return list<DepartureReminder>
     */
    private function remindersSentAt(array $localTimes): array
    {
        Notification::fake();

        foreach ($localTimes as $localTime) {
            $this->travelToLocal($localTime);
            $this->artisan('bookings:send-departure-reminders')->assertSuccessful();
        }

        return Notification::sent(
            Notification::route('mail', 'alex@example.com'),
            BookingDepartureReminderNotification::class,
        )->map(static fn (BookingDepartureReminderNotification $sent): DepartureReminder => $sent->reminder)->all();
    }

    /**
     * @param  list<string>  $runs
     * @param  list<DepartureReminder>  $expected
     */
    #[DataProvider('reminderSchedules')]
    public function test_command_sends_each_reminder_when_it_is_due(
        string $departureAt,
        string $bookedAt,
        array $runs,
        array $expected,
    ): void {
        $this->createPublicBooking($departureAt, $bookedAt);

        $this->assertSame($expected, $this->remindersSentAt($runs));
    }

    /**
     * @return array<string, array{0: string, 1: string, 2: list<string>, 3: list<DepartureReminder>}>
     */
    public static function reminderSchedules(): array
    {
        $early = DepartureReminder::Early;
        $morning = DepartureReminder::Morning;
        $longAgo = '2026-06-10 12:00';

        return [
            'nothing more than 48 hours before' => [self::DEPARTURE, $longAgo, ['2026-06-17 13:59'], []],
            'both reminders, once each' => [
                self::DEPARTURE,
                $longAgo,
                ['2026-06-17 14:00', '2026-06-17 14:15', '2026-06-19 06:59', '2026-06-19 07:00', '2026-06-19 07:15'],
                [$early, $morning],
            ],
            'missed early reminder is caught up' => [self::DEPARTURE, $longAgo, ['2026-06-18 20:00'], [$early]],
            'only the morning reminder when both were missed' => [
                self::DEPARTURE, $longAgo, ['2026-06-19 09:00', '2026-06-19 09:15'], [$morning],
            ],
            'nothing from the arrival deadline on' => [self::DEPARTURE, $longAgo, ['2026-06-19 13:55'], []],
            'early departure is reminded two hours before' => [
                '2026-06-19 08:00', '2026-06-18 12:00', ['2026-06-19 05:59', '2026-06-19 06:00'], [$morning],
            ],
            'departure just after midnight is reminded the same day' => [
                '2026-06-19 01:00', '2026-06-17 12:00', ['2026-06-18 23:45', '2026-06-19 00:00'], [$morning],
            ],
            'booked on the day of the early reminder' => [
                self::DEPARTURE, '2026-06-17 09:00', ['2026-06-17 14:00', '2026-06-19 07:00'], [$morning],
            ],
            'booked after the early reminder was due' => [
                self::DEPARTURE, '2026-06-18 21:00', ['2026-06-18 21:15', '2026-06-19 07:00'], [$morning],
            ],
            'booked on the day of departure' => [
                self::DEPARTURE, '2026-06-19 00:30', ['2026-06-19 07:00', '2026-06-19 13:00'], [],
            ],
        ];
    }

    public function test_failed_reminder_is_sent_again_on_the_next_run(): void
    {
        [$booking] = $this->createPublicBooking();
        config(['mail.default' => 'broken', 'mail.mailers.broken' => ['transport' => 'missing-transport']]);

        $this->artisan('bookings:send-departure-reminders')
            ->expectsOutput('Sent 0 departure reminder(s).')
            ->assertSuccessful();

        $this->assertNull($booking->fresh()->early_reminder_sent_at);

        $this->assertSame([DepartureReminder::Early], $this->remindersSentAt(['2026-06-17 14:15']));
        $this->assertNotNull($booking->fresh()->early_reminder_sent_at);
    }

    public function test_command_skips_booking_whose_email_was_removed(): void
    {
        [$booking] = $this->createPublicBooking();
        $booking->update(['contact_email' => null]);

        $this->assertSame([], $this->remindersSentAt(['2026-06-17 14:00']));
        $this->assertNull($booking->fresh()->early_reminder_sent_at);
    }

    /**
     * @param  list<string>  $runs
     * @param  list<DepartureReminder>  $expected
     */
    #[DataProvider('staffBookingSchedules')]
    public function test_command_reminds_guests_booked_by_staff_except_on_the_day_itself(string $receivedAt, array $runs, array $expected): void
    {
        $this->createStaffBooking($receivedAt);

        $this->assertSame($expected, $this->remindersSentAt($runs));
    }

    /**
     * @return array<string, array{0: string, 1: list<string>, 2: list<DepartureReminder>}>
     */
    public static function staffBookingSchedules(): array
    {
        $allRuns = ['2026-06-17 14:00', '2026-06-17 14:15', '2026-06-18 15:15', '2026-06-19 07:00', '2026-06-19 07:15', '2026-06-19 13:45'];

        return [
            'several days ahead' => ['2026-06-10 12:00', $allRuns, [DepartureReminder::Early, DepartureReminder::Morning]],
            'made offline, received after the early reminder was due' => ['2026-06-18 15:00', array_slice($allRuns, 2), [DepartureReminder::Morning]],
            'made offline, received after the morning reminder was due' => ['2026-06-19 09:00', array_slice($allRuns, 5), []],
            'walk-in who boards later that day' => ['2026-06-19 13:30', ['2026-06-19 13:45'], []],
        ];
    }

    public function test_reminder_of_a_staff_booking_gives_the_trip_in_french_with_only_the_button_that_works(): void
    {
        config(['mail.default' => 'array']);
        $booking = $this->createStaffBooking();
        $booking->program->update(['line_1' => '10 Dock Street', 'city' => 'Québec']);

        $this->artisan('bookings:send-departure-reminders')->assertSuccessful();

        $email = Mail::mailer('array')->getSymfonyTransport()->messages()->sole()->getOriginalMessage();
        $this->assertSame('alex@example.com', $email->getTo()[0]->getAddress());
        $this->assertSame('Rappel — votre réservation pour Harbor Tours', $email->getSubject());
        foreach ([html_entity_decode($email->getHtmlBody(), ENT_QUOTES), html_entity_decode($email->getTextBody(), ENT_QUOTES)] as $body) {
            $this->assertStringContainsString('vendredi 19 juin 2026 à 14:00', $body);
            $this->assertStringContainsString('10 Dock Street', $body);
            $this->assertStringContainsString('1 × Adult', $body);
            $this->assertStringContainsString(url('/customer/bookings'), $body);
            $this->assertStringNotContainsString('/bookings/confirm', $body);
            $this->assertStringNotContainsString('/bookings/cancel', $body);
            $this->assertStringNotContainsString('Dites-nous si vous venez', $body);
        }
    }

    #[DataProvider('staffBookingsWithoutReminder')]
    public function test_command_skips_staff_booking_that_expects_no_email(callable $change): void
    {
        $booking = $this->createStaffBooking();
        $change($booking);

        $this->assertSame([], $this->remindersSentAt(['2026-06-17 14:00', '2026-06-19 07:00']));
        Notification::assertNothingSent();
    }

    /**
     * @return array<string, array{0: callable(Booking): mixed}>
     */
    public static function staffBookingsWithoutReminder(): array
    {
        return [
            'blank email' => [static fn (Booking $booking) => $booking->update(['contact_email' => ' '])],
            'cancelled' => [static fn (Booking $booking) => $booking->delete()],
            'one seat given away' => [static fn (Booking $booking) => $booking->bookingTickets()->firstOrFail()->update(['released_at' => now()])],
            'no ticket left' => [static fn (Booking $booking) => $booking->bookingTickets()->delete()],
            'boarded early' => [static fn (Booking $booking) => Passenger::factory()->forVoyage(
                Voyage::factory()->forTrip($booking->trip)->create(['status' => VoyageStatus::Draft]),
            )->create(['booking_id' => $booking->getKey()])],
        ];
    }

    public function test_command_skips_booking_that_is_not_confirmed(): void
    {
        [$booking] = $this->createPublicBooking();
        $booking->update(['confirmation_expires_at' => $this->local('2026-06-19 14:00')]);

        $this->assertSame([], $this->remindersSentAt(['2026-06-17 14:00', '2026-06-19 07:00']));
    }

    public function test_command_skips_booking_once_someone_boarded(): void
    {
        Notification::fake();

        [$booking, , $trip] = $this->createPublicBooking();
        $voyage = Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Draft,
        ]);
        Passenger::factory()->forVoyage($voyage)->create(['booking_id' => $booking->getKey()]);

        $this->artisan('bookings:send-departure-reminders')
            ->expectsOutput('Sent 0 departure reminder(s).')
            ->assertSuccessful();

        Notification::assertNothingSent();
        $this->assertNull($booking->fresh()->early_reminder_sent_at);
    }

    public function test_command_skips_booking_when_voyage_has_started(): void
    {
        Notification::fake();

        [, , $trip] = $this->createPublicBooking();
        Voyage::factory()->forTrip($trip)->create([
            'status' => VoyageStatus::Ready,
        ]);

        $this->artisan('bookings:send-departure-reminders')
            ->expectsOutput('Sent 0 departure reminder(s).')
            ->assertSuccessful();

        Notification::assertNothingSent();
    }

    public function test_reminder_mail_shows_the_arrival_deadline_and_links_to_both_answers(): void
    {
        [$booking, $plainToken] = $this->createPublicBooking();

        $mail = $this->toMail((new BookingDepartureReminderNotification($booking, DepartureReminder::Early))->locale('en'));
        $html = html_entity_decode((string) $mail->render(), ENT_QUOTES);

        $this->assertSame('Reminder — your booking with Harbor Tours', $mail->subject);
        $this->assertStringContainsString('Be at the dock no later than 5 minutes before departure.', $html);
        $this->assertStringContainsString('no later than 1:55 PM', $html);
        $this->assertStringContainsString(url('/bookings/confirm/'.$plainToken), $html);
        $this->assertStringContainsString("I'm coming", $html);
        $this->assertStringContainsString(url('/bookings/cancel/'.$plainToken), $html);
        $this->assertStringContainsString("I'm cancelling", $html);
        $this->assertStringContainsString('The Dock Team', $html);
    }

    public function test_morning_reminder_mail_renders_in_french(): void
    {
        [$booking] = $this->createPublicBooking();

        $mail = $this->toMail((new BookingDepartureReminderNotification($booking, DepartureReminder::Morning))->locale('fr'));
        $html = html_entity_decode((string) $mail->render(), ENT_QUOTES);

        $this->assertSame("C'est aujourd'hui — votre sortie avec Harbor Tours", $mail->subject);
        $this->assertStringContainsString(
            'Soyez au quai au plus tard 5 minutes avant le départ. Après, votre place pourra être cédée.',
            $html,
        );
        $this->assertStringContainsString('à 13 h 55', $html);
        $this->assertStringContainsString('Je viens', $html);
        $this->assertStringContainsString("J'annule", $html);
    }

    private function storeUnreadableCancelToken(Booking $booking): void
    {
        DB::table('bookings')
            ->where('id', $booking->getKey())
            ->update([
                'cancel_token' => base64_encode(json_encode([
                    'iv' => base64_encode(random_bytes(16)),
                    'value' => base64_encode('stale-token'),
                    'mac' => hash_hmac('sha256', 'invalid-mac', 'invalid-key'),
                    'tag' => '',
                ], JSON_THROW_ON_ERROR)),
            ]);
    }

    public function test_command_sends_reminder_without_cancel_link_when_cancel_token_cannot_be_decrypted(): void
    {
        Notification::fake();

        [$booking] = $this->createPublicBooking();
        $this->storeUnreadableCancelToken($booking);

        $this->artisan('bookings:send-departure-reminders')
            ->expectsOutput('Sent 1 departure reminder(s).')
            ->assertSuccessful();

        Notification::assertSentOnDemand(BookingDepartureReminderNotification::class);

        $mail = $this->toMail((new BookingDepartureReminderNotification($booking->fresh(), DepartureReminder::Early))->locale('en'));

        $html = (string) $mail->render();
        $this->assertStringNotContainsString('/bookings/confirm/', $html);
        $this->assertStringNotContainsString('/bookings/cancel/', $html);
        $this->assertNotNull($booking->fresh()->early_reminder_sent_at);
    }

    public function test_plain_cancel_token_returns_null_when_encrypted_value_is_unreadable(): void
    {
        [$booking, $plainToken] = $this->createPublicBooking();

        $this->assertSame($plainToken, $booking->plainCancelToken());

        $this->storeUnreadableCancelToken($booking);

        $this->assertNull($booking->fresh()->plainCancelToken());
    }

    public function test_the_number_of_reads_does_not_grow_with_the_bookings(): void
    {
        $reads = function (int $bookings): int {
            [$booking, , , $type] = $this->createPublicBooking();
            foreach (range(2, $bookings) as $_) {
                $other = $booking->replicate(['cancel_token', 'cancel_token_hash']);
                $other->forceFill(['created_at' => $booking->created_at])->save();
                BookingTicket::factory()->create(['booking_id' => $other->getKey(), 'ticket_type_id' => $type->getKey()]);
            }
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->artisan('bookings:send-departure-reminders')->expectsOutput("Sent {$bookings} departure reminder(s).")->assertSuccessful();
            DB::disableQueryLog();
            $booking->program->update(['slug' => 'done-'.$bookings]);

            return collect(DB::getRawQueryLog())->filter(static fn (array $query): bool => str_starts_with($query['raw_query'], 'select'))->count();
        };

        $this->assertSame($reads(2), $reads(6));
    }
}
