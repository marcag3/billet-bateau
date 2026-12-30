<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Socialite\Facades\Socialite;
use Laravel\Socialite\Two\User as SocialiteUser;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class GoogleOAuthTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'services.google.client_id' => 'test-google-client-id',
            'services.google.client_secret' => 'test-google-client-secret',
            'services.google.redirect' => 'http://localhost/auth/google/callback',
        ]);
    }

    public function test_redirect_route_returns_google_authorization_redirect_when_configured(): void
    {
        User::factory()->create();
        Socialite::fake('google');

        $response = $this->get('/auth/google/redirect');

        $response->assertRedirect('https://socialite.fake/google/authorize');
    }

    public function test_redirect_route_returns_not_found_when_google_is_not_configured(): void
    {
        User::factory()->create();
        config(['services.google.client_id' => null]);

        $response = $this->get('/auth/google/redirect');

        $response->assertNotFound();
    }

    public function test_existing_user_can_sign_in_via_google_callback_and_google_id_is_linked(): void
    {
        $user = User::factory()->create([
            'email' => 'john@example.com',
            'google_id' => null,
        ]);

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-123',
            'email' => 'John@Example.com',
            'email_verified' => true,
        ]));

        $response = $this->get('/auth/google/callback');

        $response->assertRedirect('/app');
        $this->assertAuthenticatedAs($user);

        $user->refresh();
        $this->assertSame('google-123', $user->google_id);

        $this->getJson('/api/auth/me')
            ->assertOk()
            ->assertJsonPath('user.email', 'john@example.com');
    }

    public function test_existing_google_id_logs_in_without_overwriting_linked_account(): void
    {
        $user = User::factory()->create([
            'email' => 'john@example.com',
            'google_id' => 'google-123',
        ]);

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-123',
            'email' => 'john@example.com',
            'email_verified' => true,
        ]));

        $response = $this->get('/auth/google/callback');

        $response->assertRedirect('/app');
        $this->assertAuthenticatedAs($user);

        $user->refresh();
        $this->assertSame('google-123', $user->google_id);
    }

    public function test_unknown_google_email_redirects_to_login_with_error_and_does_not_authenticate(): void
    {
        User::factory()->create();

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-unknown',
            'email' => 'unknown@example.com',
            'email_verified' => true,
        ]));

        $response = $this->get('/auth/google/callback');

        $response
            ->assertRedirect('/app/login?error=google_account_not_found');
        $this->assertGuest();
    }

    public function test_someone_who_cancels_at_google_does_not_read_that_the_sign_in_failed(): void
    {
        User::factory()->create();

        $this->get('/auth/google/callback?error=access_denied&state=x')->assertRedirect('/app/login?error=google_denied');
        $this->get('/auth/google/callback?error=server_error&state=x')->assertRedirect('/app/login?error=google_failed');

        $this->assertGuest();
    }

    public function test_redirect_route_preserves_intended_url_for_callback(): void
    {
        User::factory()->create();
        Socialite::fake('google');

        $this->get('/auth/google/redirect?redirect='.urlencode('/app/programs'))
            ->assertRedirect('https://socialite.fake/google/authorize');

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-123',
            'email' => 'john@example.com',
            'email_verified' => true,
        ]));

        User::factory()->create([
            'email' => 'john@example.com',
        ]);

        $this->get('/auth/google/callback')
            ->assertRedirect('/app/programs');
    }

    #[TestWith(['/app/invite/abc?from=email', '&redirect=%2Finvite%2Fabc%3Ffrom%3Demail'])]
    #[TestWith(['/app', ''])]
    #[TestWith(['https://evil.example/phish', ''])]
    public function test_a_refusal_gives_the_page_that_was_asked_for_back_to_the_sign_in_page(string $page, string $given): void
    {
        User::factory()->create();
        Socialite::fake('google');

        $this->get('/auth/google/redirect?redirect='.urlencode($page));

        $this->get('/auth/google/callback?error=access_denied&state=x')
            ->assertRedirect('/app/login?error=google_denied'.$given);
    }

    #[TestWith(['refused'])]
    #[TestWith(['left without an answer'])]
    public function test_a_page_asked_for_before_does_not_open_for_whoever_signs_in_next(string $end): void
    {
        $user = User::factory()->create(['email' => 'john@example.com']);
        Socialite::fake('google');
        $this->get('/auth/google/redirect?redirect=/app/invite/abc');
        if ($end === 'refused') {
            $this->get('/auth/google/callback?error=access_denied&state=x');
        } else {
            $this->get('/auth/google/redirect');
        }

        Socialite::fake('google', SocialiteUser::fake(['id' => 'google-123', 'email' => 'john@example.com', 'email_verified' => true]));

        $this->get('/auth/google/callback')->assertRedirect('/app');
        $this->assertAuthenticatedAs($user);
    }

    public function test_callback_rejects_external_intended_url(): void
    {
        User::factory()->create();
        Socialite::fake('google');

        $this->withSession(['oauth.intended_url' => 'https://evil.example/phish'])
            ->get('/auth/google/redirect')
            ->assertRedirect('https://socialite.fake/google/authorize');

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-123',
            'email' => 'john@example.com',
            'email_verified' => true,
        ]));

        User::factory()->create([
            'email' => 'john@example.com',
        ]);

        $this->get('/auth/google/callback')
            ->assertRedirect('/app');
    }

    public function test_redirect_sanitizes_external_redirect_query_param(): void
    {
        User::factory()->create();
        Socialite::fake('google');

        $this->get('/auth/google/redirect?redirect='.urlencode('https://evil.example/phish'))
            ->assertRedirect('https://socialite.fake/google/authorize');

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-123',
            'email' => 'john@example.com',
            'email_verified' => true,
        ]));

        User::factory()->create([
            'email' => 'john@example.com',
        ]);

        $this->get('/auth/google/callback')
            ->assertRedirect('/app');
    }

    public function test_unverified_google_email_does_not_sign_in_to_matching_account(): void
    {
        $user = User::factory()->create([
            'email' => 'john@example.com',
            'google_id' => null,
        ]);

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-attacker',
            'email' => 'john@example.com',
            'email_verified' => false,
        ]));

        $response = $this->get('/auth/google/callback');

        $response->assertRedirect('/app/login?error=google_account_not_found');
        $this->assertGuest();
        $this->assertNull($user->refresh()->google_id);
    }

    /**
     * @param  array<string, mixed>  $account
     */
    #[TestWith([['email_verified_at' => null, 'google_id' => null]], 'address never verified')]
    #[TestWith([['google_id' => 'google-other']], 'linked to another Google account')]
    public function test_address_alone_does_not_open_an_account_that_may_be_someone_elses(array $account): void
    {
        $user = User::factory()->create(['email' => 'john@example.com', ...$account]);

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-123',
            'email' => 'john@example.com',
            'email_verified' => true,
        ]));

        $this->get('/auth/google/callback')->assertRedirect('/app/login?error=google_account_not_linked');

        $this->assertGuest();
        $this->assertSame($account['google_id'], $user->refresh()->google_id);
    }

    #[TestWith(['john@example.com', true])]
    #[TestWith(['new@example.com', false])]
    public function test_linked_account_verifies_only_the_address_that_google_knows(string $email, bool $isVerified): void
    {
        $user = User::factory()->unverified()->create(['email' => $email, 'google_id' => 'google-123']);

        Socialite::fake('google', SocialiteUser::fake([
            'id' => 'google-123',
            'email' => 'john@example.com',
            'email_verified' => true,
        ]));

        $this->get('/auth/google/callback')->assertRedirect('/app');

        $this->assertAuthenticatedAs($user);
        $this->assertSame($isVerified, $user->refresh()->email_verified_at !== null);
    }
}
