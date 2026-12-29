<?php

namespace Tests\Feature;

use App\Actions\ConfirmCustomerBookingAction;
use App\Actions\CreatePublicBookingAction;
use App\Actions\PublicBookingHoldAction;
use App\Actions\UseCustomerLinkAction;
use App\Data\Programs\PublicBookingStoreData;
use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use App\Support\Trips\TripSeatOccupancy;
use Closure;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use LogicException;
use Tests\Support\RunsSimultaneousRequests;
use Tests\TestCase;

class CustomerLinkConcurrencyTest extends TestCase
{
    use RunsSimultaneousRequests;

    private Program $program;

    private TicketType $ticketType;

    protected function setUp(): void
    {
        parent::setUp();

        $this->program = Program::factory()->withOwner(User::factory()->create())->create();
        $this->ticketType = TicketType::factory()->forProgram($this->program)->create([
            'min_per_purchase' => 1,
            'max_per_purchase' => 10,
        ]);
    }

    public function test_simultaneous_confirmations_never_overbook(): void
    {
        $trip = $this->tripWithCapacity(2);
        // The second booking took the seats of the first one, which had expired.
        $expired = $this->linkToBooking($trip, 'late@example.com', now()->subMinute());
        $pending = $this->linkToBooking($trip, 'alex@example.com', now()->addMinutes(10));

        $confirmed = $this->race([
            self::useLink($expired),
            self::useLink($pending),
            self::useLink($pending),
            self::useLink($pending),
        ]);

        $this->assertFalse($confirmed[0]);
        $this->assertCount(1, array_filter($confirmed));
        $this->assertDatabaseCount('customers', 1);
        $this->assertSame(1, Booking::query()->whereNull('confirmation_expires_at')->count());
        $this->assertSame(2, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_simultaneous_sign_ins_of_a_guest_booked_by_staff_create_one_account(): void
    {
        Booking::factory()->forTrip($this->tripWithCapacity(2))->create(['contact_email' => 'alex@example.com']);
        [$first, $second, $third] = array_map(
            static fn (): string => Str::after(CustomerLink::issueUrl('alex@example.com', now()->addMinutes(10)), '#'),
            range(1, 3),
        );

        $signedIn = $this->race([self::useLink($first), self::useLink($first), self::useLink($second), self::useLink($third)]);

        $this->assertCount(3, array_filter($signedIn));
        $this->assertDatabaseCount('customers', 1);
    }

    public function test_a_guest_who_confirms_from_their_account_and_from_the_email_at_once_is_confirmed_once(): void
    {
        $trip = $this->tripWithCapacity(2);
        $link = $this->linkToBooking($trip, 'alex@example.com', now()->addMinutes(10));
        $customer = Customer::factory()->create(['email' => 'alex@example.com']);
        // Every request read the booking before the others confirmed it.
        $booking = Booking::query()->sole();
        $confirm = self::sendsConfirmation(static function () use ($booking, $customer): void {
            try {
                app(ConfirmCustomerBookingAction::class)->handle($booking, $customer);
            } catch (ValidationException $exception) {
                throw new LogicException('Refused although the booking is confirmed.', previous: $exception);
            }
        });

        $sent = $this->race([$confirm, $confirm, $confirm, self::sendsConfirmation(self::useLink($link))]);

        $this->assertCount(1, array_filter($sent));
        $this->assertTrue($booking->refresh()->isConfirmed());
    }

    public function test_simultaneous_bookings_respect_the_capacity(): void
    {
        $trip = $this->tripWithCapacity(1);

        $booked = $this->race(array_map(
            fn (int $guest): Closure => $this->book($trip, "guest{$guest}@example.com"),
            range(1, 4),
        ));

        $this->assertCount(1, array_filter($booked));
        $this->assertSame(1, TripSeatOccupancy::forTrip($trip->getKey()));
    }

    public function test_simultaneous_bookings_of_a_guest_respect_their_limit(): void
    {
        $booked = $this->race(array_map(
            fn (): Closure => $this->book($this->tripWithCapacity(5), 'alex@example.com'),
            range(1, 4),
        ));

        $this->assertCount(2, array_filter($booked));
    }

    public function test_a_correction_and_the_old_link_opened_at_once_never_both_win(): void
    {
        foreach (range(1, 3) as $attempt) {
            $trip = $this->tripWithCapacity(2);
            $oldLink = $this->linkToBooking($trip, "wrong{$attempt}@example.com", now()->addMinutes(10));
            $booking = Booking::query()->where('trip_id', $trip->getKey())->sole();
            $token = Str::random(64);
            $booking->update(['guest_token_hash' => Booking::hashGuestToken($token)]);

            [$confirmed, $corrected] = $this->race([
                self::useLink($oldLink),
                static fn () => app(PublicBookingHoldAction::class)->correctEmail($token, "right{$attempt}@example.com"),
            ]);

            $booking->refresh();
            $this->assertNotSame($confirmed, $corrected);
            $this->assertSame($confirmed, $booking->isConfirmed());
            $this->assertSame($corrected ? "right{$attempt}@example.com" : "wrong{$attempt}@example.com", $booking->contact_email);
            $this->assertSame(2, TripSeatOccupancy::forTrip($trip->getKey()));
        }
    }

    public function test_simultaneous_corrections_to_an_address_respect_its_limit(): void
    {
        $corrections = array_map(function (int $guest): Closure {
            $trip = $this->tripWithCapacity(2);
            $this->linkToBooking($trip, "guest{$guest}@example.com", now()->addMinutes(10));
            $token = Str::random(64);
            Booking::query()->where('trip_id', $trip->getKey())->sole()
                ->update(['guest_token_hash' => Booking::hashGuestToken($token)]);

            return static fn () => app(PublicBookingHoldAction::class)->correctEmail($token, 'alex@example.com');
        }, range(1, 4));

        $this->assertCount(2, array_filter($this->race($corrections)));
    }

    /**
     * Counts as refused when the task sends no confirmation email.
     */
    private static function sendsConfirmation(Closure $task): Closure
    {
        return static function () use ($task): void {
            Notification::fake();
            $task();

            if (Notification::sentNotifications() === []) {
                throw ValidationException::withMessages(['email' => 'None.']);
            }
        };
    }

    private static function useLink(string $token): Closure
    {
        return static fn () => app(UseCustomerLinkAction::class)->handle($token);
    }

    private function book(Trip $trip, string $email): Closure
    {
        $programId = $this->program->getKey();
        $payload = [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [$this->ticketType->getKey() => 1],
            'contact_name' => 'Alex River',
            'contact_email' => $email,
            'country' => 'CA',
        ];

        return static fn () => app(CreatePublicBookingAction::class)->handle(
            Program::query()->findOrFail($programId),
            PublicBookingStoreData::from($payload),
        );
    }

    private function tripWithCapacity(int $capacity): Trip
    {
        $trip = Trip::factory()->forProgram($this->program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => $capacity])->save();

        return $trip;
    }

    private function linkToBooking(Trip $trip, string $email, \DateTimeInterface $expiresAt): string
    {
        $booking = Booking::factory()->forTrip($trip)->create([
            'contact_email' => $email,
            'confirmation_expires_at' => $expiresAt,
        ]);
        BookingTicket::factory()->count(2)->create([
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => $this->ticketType->getKey(),
        ]);

        return Str::after(CustomerLink::issueUrl($email, now()->addMinutes(10), $booking), '#');
    }
}
