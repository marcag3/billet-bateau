<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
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
