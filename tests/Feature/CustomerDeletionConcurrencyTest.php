<?php

namespace Tests\Feature;

use App\Actions\CreatePublicBookingAction;
use App\Actions\PublicBookingHoldAction;
use App\Actions\UseCustomerLinkAction;
use App\Data\Programs\PublicBookingStoreData;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use Closure;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\RunsSimultaneousRequests;
use Tests\TestCase;

/**
 * Whatever a guest does while their last booking goes, they end with an account and a booking, or with no account.
 */
class CustomerDeletionConcurrencyTest extends TestCase
{
    use RunsSimultaneousRequests;

    private const string DELETION = 'DELETE FROM programs WHERE id = ?';

    private Program $deleted;

    private Program $other;

    protected function setUp(): void
    {
        parent::setUp();

        $staff = User::factory()->create();
        $this->deleted = Program::factory()->withOwner($staff)->create();
        $this->other = Program::factory()->withOwner($staff)->create(['is_active' => true, 'end_date' => now()->addYear()]);
    }

    #[TestWith(['/^select .* from "trips"/'], 'the booking first')]
    #[TestWith(['/^insert into "bookings"/'], 'the booking just made')]
    #[TestWith([null], 'the deletion first')]
    public function test_a_guest_who_books_during_the_deletion_has_a_booking_and_no_lost_account(?string $pause): void
    {
        $customer = Customer::factory()->create(['email' => 'marie@example.com']);
        $this->booking($this->deleted);
        $trip = $this->trip($this->other);
        $ticketType = TicketType::factory()->forProgram($this->other)->create();
        $programId = $this->other->getKey();
        $payload = [
            'guest_token' => Str::random(64),
            'trip_id' => $trip->getKey(),
            'ticket_quantities' => [$ticketType->getKey() => 1],
            'contact_name' => 'Marie',
            'contact_email' => 'marie@example.com',
            'country' => 'CA',
        ];

        $this->assertSame([true, true], $this->race([
            self::pausedAt($pause, static fn () => app(CreatePublicBookingAction::class)->handle(
                Program::query()->findOrFail($programId),
                PublicBookingStoreData::from($payload),
                $customer,
            )),
            $this->deletion($this->deleted, $pause === null),
        ]));

        $booking = Booking::query()->sole();
        $this->assertSame($trip->getKey(), $booking->trip_id);
        // Without the account, the guest confirms by email, and gets a new one.
        $this->assertSame(Customer::query()->exists(), $booking->isConfirmed());
        $this->assertSame(Customer::query()->value('id'), $booking->customer_id);
    }

    #[TestWith(['/^select .* from "bookings"/'], 'the link first')]
    #[TestWith(['/^insert into "customers"/'], 'the account just made')]
    #[TestWith([null], 'the deletion first')]
    public function test_a_guest_whom_staff_booked_and_who_signs_in_during_the_deletion_has_no_account(?string $pause): void
    {
        $this->booking($this->deleted);
        $token = Str::after(CustomerLink::issueUrl('marie@example.com', now()->addHour()), '#');

        $this->race([
            self::pausedAt($pause, static fn () => app(UseCustomerLinkAction::class)->handle($token)),
            $this->deletion($this->deleted, $pause === null),
        ]);

        $this->assertDatabaseCount('bookings', 0);
        $this->assertDatabaseCount('customers', 0);
        $this->assertDatabaseCount('customer_links', 0);
    }

    public function test_a_guest_of_two_programs_who_signs_in_during_the_deletion_of_the_latest_has_an_account(): void
    {
        $this->booking($this->other, ['created_at' => now()->subDay()]);
        $this->booking($this->deleted);
        $token = Str::after(CustomerLink::issueUrl('marie@example.com', now()->addHour()), '#');

        $this->assertSame([true, true], $this->race([
            self::pausedAt(null, static fn () => app(UseCustomerLinkAction::class)->handle($token)),
            $this->deletion($this->deleted, isFirst: true),
        ]));

        $this->assertDatabaseHas('customers', ['email' => 'marie@example.com']);
    }

    #[TestWith(['/^insert into "customers"/'], 'the account just made')]
    #[TestWith([null], 'the deletion first')]
    public function test_a_guest_who_confirms_during_the_deletion_has_no_account(?string $pause): void
    {
        $booking = $this->booking($this->deleted, ['confirmation_expires_at' => now()->addMinutes(10)]);
        $token = Str::after(CustomerLink::issueUrl('marie@example.com', now()->addHour(), $booking), '#');

        $this->race([
            self::pausedAt($pause, static fn () => app(UseCustomerLinkAction::class)->handle($token)),
            $this->deletion($this->deleted, $pause === null),
        ]);

        $this->assertDatabaseCount('bookings', 0);
        $this->assertDatabaseCount('customers', 0);
        $this->assertDatabaseCount('customer_links', 0);
    }

    #[TestWith(['/^update "booking_tickets"/'], 'the correction first')]
    #[TestWith([null], 'the deletion first')]
    public function test_a_guest_who_corrects_an_address_to_theirs_during_the_deletion_keeps_the_booking(?string $pause): void
    {
        $customer = Customer::factory()->create(['email' => 'marie@example.com']);
        $this->booking($this->deleted);
        $hold = $this->booking($this->other, [
            'contact_email' => 'mari@example.com',
            'confirmation_expires_at' => now()->addMinutes(10),
            'guest_token_hash' => Booking::hashGuestToken('secret'),
        ]);

        $this->assertSame([true, true], $this->race([
            self::pausedAt($pause, static fn () => app(PublicBookingHoldAction::class)->correctEmail('secret', 'marie@example.com', $customer)),
            $this->deletion($this->deleted, $pause === null),
        ]));

        $hold->refresh();
        $this->assertSame('marie@example.com', $hold->contact_email);
        $this->assertSame(Customer::query()->exists(), $hold->isConfirmed());
        $this->assertSame(Customer::query()->value('id'), $hold->customer_id);
    }

    /**
     * Each deletion still sees the booking of the other one.
     */
    public function test_two_programs_deleted_at_once_leave_no_account(): void
    {
        foreach (range(1, 20) as $guest) {
            $email = "guest{$guest}@example.com";
            $customer = Customer::factory()->create(['email' => $email]);
            foreach ([$this->deleted, $this->other] as $program) {
                $this->booking($program, ['contact_email' => $email, 'customer_id' => $customer->getKey()]);
            }
        }

        $this->assertSame([true, true], $this->race([$this->deletion($this->deleted), $this->deletion($this->other)]));

        $this->assertDatabaseCount('bookings', 0);
        $this->assertDatabaseCount('customers', 0);
    }

    /**
     * Its transaction stays open a while after it, so that the other request meets it.
     */
    private function deletion(Program $program, bool $isFirst = false): Closure
    {
        $programId = $program->getKey();

        return static function () use ($programId, $isFirst): void {
            usleep($isFirst ? 0 : 500_000);
            DB::transaction(static function () use ($programId): void {
                DB::delete(self::DELETION, [$programId]);
                usleep(1_000_000);
            });
        };
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function booking(Program $program, array $attributes = []): Booking
    {
        return Booking::factory()->forTrip($this->trip($program))->create(['contact_email' => 'marie@example.com', ...$attributes]);
    }

    private function trip(Program $program): Trip
    {
        return Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()]);
    }
}
