<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

class VisitorRateLimitTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        $_SERVER['TRUSTED_PROXIES'] = '10.0.0.5';

        parent::setUp();
    }

    protected function tearDown(): void
    {
        unset($_SERVER['TRUSTED_PROXIES']);

        parent::tearDown();
    }

    public function test_visitors_behind_the_proxy_have_separate_sign_in_limits(): void
    {
        User::factory()->create();

        for ($attempt = 0; $attempt < 20; $attempt++) {
            $this->signInThroughProxy('198.51.100.7', $attempt)->assertUnprocessable();
        }

        $this->signInThroughProxy('198.51.100.7', 20)->assertTooManyRequests();
        $this->signInThroughProxy('198.51.100.8', 21)->assertUnprocessable();
    }

    public function test_an_invented_address_does_not_give_a_new_sign_in_limit(): void
    {
        User::factory()->create();

        for ($attempt = 0; $attempt < 20; $attempt++) {
            $this->signInThroughProxy("192.0.2.{$attempt}, 198.51.100.7", $attempt)->assertUnprocessable();
        }

        $this->signInThroughProxy('192.0.2.200, 198.51.100.7', 20)->assertTooManyRequests();
        $this->signInThroughProxy('198.51.100.8', 21)->assertUnprocessable();
    }

    /**
     * Guests on the Wi-Fi of the dock share one address. Each sends here what the pages send, from the home page to
     * the return from the email.
     */
    public function test_a_group_of_thirty_books_in_the_same_minute_from_one_address(): void
    {
        Notification::fake();
        $this->freezeSecond();
        $program = Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'lake-tours']);
        $trip = Trip::factory()->forProgram($program)->create(['scheduled_departure_at' => now()->addWeek()]);
        $trip->product->forceFill(['capacity' => 30])->save();
        $ticketType = TicketType::factory()->forProgram($program)->create(['min_per_purchase' => 1, 'max_per_purchase' => 10]);

        for ($guest = 0; $guest < 30; $guest++) {
            $this->getJson('/api/customer/session')->assertOk();
            $this->getJson('/api/public/programs')->assertOk();
            $this->getJson('/api/public/programs/lake-tours')->assertOk();
            // Once with the page, then at the step of the tickets and at the one of the contact.
            for ($read = 0; $read < 3; $read++) {
                $this->getJson('/api/public/programs/lake-tours/booking-options')->assertOk();
            }

            $token = Str::random(64);
            $this->postJson('/api/public/programs/lake-tours/bookings', [
                'guest_token' => $token,
                'trip_id' => $trip->getKey(),
                'ticket_quantities' => [$ticketType->getKey() => 1],
                'contact_name' => 'Alex River',
                'contact_email' => "guest{$guest}@example.com",
                'country' => 'CA',
            ])->assertCreated();

            // Once with the result, then when the guest comes back from their emails.
            $this->postJson('/api/public/bookings/hold', ['token' => $token])->assertOk();
            $this->postJson('/api/public/bookings/hold', ['token' => $token])->assertOk();
        }
    }

    public function test_a_group_of_thirty_signs_in_in_the_same_minute_from_one_address(): void
    {
        Notification::fake();
        $this->freezeSecond();

        for ($guest = 0; $guest < 30; $guest++) {
            $email = Customer::factory()->create()->email;
            $token = Str::after(CustomerLink::issueUrl($email, now()->addMinutes(30)), '#');

            $this->getJson('/api/customer/session')->assertOk();
            $this->postJson('/api/customer/link', ['email' => $email])->assertNoContent();
            // The link opens the site in another tab.
            $this->getJson('/api/customer/session')->assertOk();
            $this->postJson('/api/customer/link/preview', ['token' => $token])->assertJsonPath('valid', true);
            $this->postJson('/api/customer/link/use', ['token' => $token])->assertOk();
            $this->getJson('/api/customer/bookings')->assertOk();
        }
    }

    #[TestWith(['POST', '/api/public/programs/lake-tours/bookings', 30])]
    #[TestWith(['POST', '/api/public/bookings/hold/resend', 30])]
    #[TestWith(['POST', '/api/public/bookings/hold/email', 30])]
    #[TestWith(['POST', '/api/customer/link', 30])]
    #[TestWith(['GET', '/api/customer/bookings', 120])]
    public function test_one_address_has_a_limit_a_minute_whoever_calls(string $method, string $url, int $limit): void
    {
        Notification::fake();
        $this->freezeSecond();
        Program::factory()->withOwner(User::factory()->create())->create(['slug' => 'lake-tours']);
        $customers = Customer::factory()->count(2)->create();
        $call = function (int $attempt, string $address) use ($method, $url, $customers): TestResponse {
            Auth::guard('customer')->setUser($customers[$attempt % 2]);

            return $this->withServerVariables(['REMOTE_ADDR' => $address])->json($method, $url, [
                'email' => "guest{$attempt}@example.com",
                'contact_email' => "guest{$attempt}@example.com",
            ]);
        };

        for ($attempt = 0; $attempt < $limit; $attempt++) {
            $this->assertNotSame(429, $call($attempt, '198.51.100.7')->status(), "Call {$attempt} was refused.");
        }

        $call($limit, '198.51.100.7')->assertTooManyRequests();
        $this->assertNotSame(429, $call($limit, '198.51.100.8')->status());
    }

    /**
     * Each attempt uses its own email, so that only the limit by address can stop it.
     *
     * @return TestResponse<Response>
     */
    private function signInThroughProxy(string $forwardedFor, int $attempt): TestResponse
    {
        return $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.5'])->postJson('/login', [
            'email' => "guest{$attempt}@example.com",
            'password' => 'invalid-password',
        ], ['X-Forwarded-For' => $forwardedFor]);
    }
}
