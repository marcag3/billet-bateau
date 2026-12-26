<?php

namespace Tests\Feature;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\Program;
use App\Models\ProgramInvitation;
use App\Models\Trip;
use App\Models\User;
use App\Models\Voyage;
use App\Notifications\BookingCancellationNotification;
use App\Notifications\BookingConfirmationNotification;
use App\Notifications\BookingDepartureReminderNotification;
use App\Notifications\BookingModifiedNotification;
use App\Notifications\BookingReactivationNotification;
use App\Notifications\ConfirmBookingEmailNotification;
use App\Notifications\ConfirmNewEmailNotification;
use App\Notifications\CustomerLoginLinkNotification;
use App\Notifications\EmailChangeRequestedNotification;
use App\Notifications\ProgramInvitationNotification;
use App\Notifications\TripCancellationNotification;
use App\Support\Bookings\BookingLifecycle;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Notifications\Notification as BaseNotification;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class NotificationMailLocaleTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @param  Closure(Booking): BaseNotification  $makeNotification
     */
    #[DataProvider('notifications')]
    public function test_whole_mail_is_in_the_recipient_language(Closure $makeNotification): void
    {
        $this->app->setLocale('en');
        $program = Program::factory()->withOwner(User::factory()->create())->create();
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addDay()]);
        $token = Str::random(64);
        $booking = Booking::factory()->forTrip($trip)->create([
            'cancel_token' => $token,
            'cancel_token_hash' => hash('sha256', $token),
        ]);

        Notification::sendNow(
            (new AnonymousNotifiable)->route('mail', 'alex@example.com'),
            $makeNotification($booking)->locale('fr'),
        );

        $html = Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage()->getHtmlBody();
        $html = html_entity_decode((string) $html, ENT_QUOTES);
        $this->assertStringContainsString('lang="fr"', $html);
        $this->assertStringContainsString('Bonjour', $html);
        $this->assertStringContainsString('Cordialement,', $html);
        $this->assertStringContainsString('Tous droits réservés.', $html);
        $this->assertStringNotContainsString('having trouble clicking', $html);
        $this->assertSame('en', $this->app->getLocale());
    }

    /**
     * @return array<string, array{Closure(Booking): BaseNotification}>
     */
    public static function notifications(): array
    {
        return [
            'confirmation' => [static fn (Booking $booking) => new BookingConfirmationNotification($booking)],
            'email confirmation' => [static fn (Booking $booking) => new ConfirmBookingEmailNotification($booking, 'https://example.com')],
            'login link' => [static fn (Booking $booking) => new CustomerLoginLinkNotification(Customer::factory()->create(), 'https://example.com', 30)],
            'email change' => [static fn (Booking $booking) => new ConfirmNewEmailNotification('Alex', 'https://example.net', 60)],
            'email change notice' => [static fn (Booking $booking) => new EmailChangeRequestedNotification('Alex', 'new@example.net')],
            'reminder' => [static fn (Booking $booking) => new BookingDepartureReminderNotification($booking, DepartureReminder::Early)],
            'modification' => [static fn (Booking $booking) => new BookingModifiedNotification($booking)],
            'cancellation' => [static function (Booking $booking): BookingCancellationNotification {
                $booking->delete();

                return new BookingCancellationNotification($booking);
            }],
            'trip cancellation' => [static function (Booking $booking): TripCancellationNotification {
                $booking = app(BookingLifecycle::class)->cancelAllWithTrip(Voyage::factory()->forTrip($booking->trip)->create())->sole();

                return new TripCancellationNotification($booking);
            }],
            'reactivation' => [static fn (Booking $booking) => new BookingReactivationNotification($booking)],
            'invitation' => [static fn (Booking $booking) => new ProgramInvitationNotification(
                ProgramInvitation::query()->create([
                    'program_id' => $booking->program_id,
                    'invited_by_user_id' => User::factory()->create()->id,
                    'email' => 'alex@example.com',
                    'role' => 'admin',
                    'token_hash' => hash('sha256', 'token'),
                    'expires_at' => now()->addDays(7),
                ]),
                Str::random(64),
            )],
        ];
    }
}
