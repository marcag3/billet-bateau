<?php

namespace Tests\Feature;

use App\Actions\PublicBookingHoldAction;
use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Program;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * The account of a guest lasts as long as their bookings, in any program and in any state. The database deletes it with
 * the last one, whatever removes that one.
 */
class CustomerDeletionTest extends TestCase
{
    use RefreshDatabase;

    private User $staff;

    private Program $program;

    private Customer $customer;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->staff = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->staff)->create();
        $this->customer = Customer::factory()->create(['email' => 'marie@example.com']);
    }

    /**
     * @param  callable(self, Booking): mixed  $remove
     */
    #[DataProvider('waysToLoseABooking')]
    public function test_a_guest_who_loses_their_last_booking_loses_their_account_and_their_links(callable $remove): void
    {
        $booking = $this->booking($this->program);
        CustomerLink::issueUrl('marie@example.com', now()->addHour());
        $other = Customer::factory()->create();

        $remove($this, $booking);

        $this->assertModelMissing($this->customer);
        $this->assertDatabaseMissing('customer_links', ['email' => 'marie@example.com']);
        $this->assertModelExists($other);
    }

    /**
     * @param  callable(self, Booking): mixed  $remove
     */
    #[DataProvider('waysToLoseABooking')]
    public function test_a_guest_with_another_booking_keeps_their_account_and_their_links(callable $remove): void
    {
        $booking = $this->booking($this->program);
        $this->booking(Program::factory()->withOwner($this->staff)->create(), [
            'contact_email' => 'Marie@Example.com', 'deleted_at' => now(), 'cancelled_by' => BookingCancelledBy::Customer,
        ]);
        CustomerLink::issueUrl('marie@example.com', now()->addHour());

        $remove($this, $booking);

        $this->assertModelExists($this->customer);
        $this->assertDatabaseHas('customer_links', ['email' => 'marie@example.com']);
    }

    /**
     * @return array<string, array{callable(self, Booking): mixed}>
     */
    public static function waysToLoseABooking(): array
    {
        return [
            'staff delete the program' => [static function (self $test): void {
                $test->program->trips()->update(['scheduled_departure_at' => now()->subWeek()]);
                $test->upload('DELETE', 'programs', $test->program->getKey());
            }],
            'someone deletes the program in the database' => [static fn (self $test) => DB::delete('DELETE FROM programs WHERE id = ?', [$test->program->getKey()])],
            'someone deletes the booking for good' => [static fn (self $test, Booking $booking) => $booking->forceDelete()],
            'staff correct the address' => [static fn (self $test, Booking $booking) => $test->upload('PATCH', 'bookings', $booking->getKey(), ['contact_email' => 'marie@example.org'])],
            'staff remove the address' => [static fn (self $test, Booking $booking) => $test->upload('PATCH', 'bookings', $booking->getKey(), ['contact_email' => null])],
            'the guest corrects the address of a booking on hold' => [static function (self $test, Booking $booking): void {
                $booking->update(['confirmation_expires_at' => now()->addMinutes(10), 'guest_token_hash' => Booking::hashGuestToken('secret')]);
                app(PublicBookingHoldAction::class)->correctEmail('secret', 'marie@example.org');
            }],
        ];
    }

    /**
     * @param  callable(Booking): mixed  $change
     */
    #[DataProvider('waysToKeepABooking')]
    public function test_a_booking_in_any_state_keeps_the_account(callable $change): void
    {
        $change($this->booking($this->program));

        $this->assertModelExists($this->customer);
    }

    /**
     * @return array<string, array{callable(Booking): mixed}>
     */
    public static function waysToKeepABooking(): array
    {
        return [
            'cancelled' => [static fn (Booking $booking) => $booking->forceFill(['deleted_at' => now(), 'cancelled_by' => BookingCancelledBy::Staff])->save()],
            'expired' => [static fn (Booking $booking) => $booking->update(['confirmation_expires_at' => now()->subDay()])],
            'the same address in capitals' => [static fn (Booking $booking) => $booking->update(['contact_email' => 'MARIE@example.com'])],
        ];
    }

    public function test_a_signed_in_guest_is_signed_out_and_gets_an_account_back_by_booking_again(): void
    {
        $this->booking($this->program);
        $token = Str::after(CustomerLink::issueUrl('marie@example.com', now()->addHour()), '#');
        $this->postJson('/api/customer/link/use', ['token' => $token])->assertOk();
        $this->getJson('/api/customer/bookings')->assertOk()->assertJsonCount(1, 'data');

        $this->program->delete();
        $this->app['auth']->forgetGuards();

        $this->getJson('/api/customer/session')->assertOk()->assertJsonPath('customer', null);
        $this->getJson('/api/customer/bookings')->assertUnauthorized();

        $booking = $this->booking(Program::factory()->withOwner($this->staff)->create(), ['confirmation_expires_at' => now()->addMinutes(10)]);
        $token = Str::after(CustomerLink::issueUrl('marie@example.com', now()->addHour(), $booking), '#');
        $this->postJson('/api/customer/link/use', ['token' => $token])->assertOk()->assertJsonPath('customer.email', 'marie@example.com');
        $this->getJson('/api/customer/bookings')->assertOk()->assertJsonCount(1, 'data');
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function booking(Program $program, array $attributes = []): Booking
    {
        return Booking::factory()
            ->forTrip(Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()]))
            ->create(['contact_email' => 'marie@example.com', 'customer_id' => $this->customer->fresh()?->getKey(), ...$attributes]);
    }

    /**
     * @param  array<string, mixed>|null  $data
     */
    private function upload(string $op, string $type, string $id, ?array $data = null): void
    {
        $this->actingAs($this->staff)
            ->postJson('/api/powersync/upload', ['crud' => [array_filter(['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data])]])
            ->assertOk()
            ->assertJsonPath('results.0.status', 'applied');
    }
}
