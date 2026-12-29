<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cookie;
use Illuminate\Testing\TestResponse;
use Laravel\Socialite\Facades\Socialite;
use Laravel\Socialite\Two\User as SocialiteUser;
use Tests\TestCase;

/**
 * On a shared tablet, someone signs in while the app does not know that the session of the person before is still open.
 */
class SignInOverOpenSessionTest extends TestCase
{
    use RefreshDatabase;

    private User $earlier;

    private User $next;

    /** The « remember me » cookie of the earlier person, which signs them in again once the session is over. */
    private string $recaller;

    protected function setUp(): void
    {
        parent::setUp();

        [$this->earlier, $this->next] = User::factory()->count(2)->create();
        $signIn = $this->signIn($this->earlier, ['remember' => true])->assertOk();
        $this->recaller = (string) $signIn->getCookie($this->recallerName())?->getValue();
        $this->endSession();

        $this->withCredentials()->withCookie($this->recallerName(), $this->recaller);
        $this->getJson('/api/auth/me')->assertJsonPath('user.id', $this->earlier->id);
        Auth::forgetGuards();
    }

    public function test_the_session_of_the_next_person_replaces_the_earlier_one(): void
    {
        $this->withSession(['left_by' => 'the earlier person']);

        $this->signIn($this->next)
            ->assertOk()
            ->assertJsonPath('user.id', $this->next->id)
            ->assertCookieExpired($this->recallerName())
            ->assertSessionMissing('left_by');

        $this->getJson('/api/auth/me')->assertJsonPath('user.id', $this->next->id);
    }

    public function test_the_next_person_can_be_remembered_in_turn(): void
    {
        $response = $this->signIn($this->next, ['remember' => true])->assertOk();

        $this->assertStringStartsWith($this->next->id.'|', (string) $response->getCookie($this->recallerName())?->getValue());
    }

    public function test_the_earlier_person_stays_signed_in_on_their_other_devices(): void
    {
        $this->signIn($this->next)->assertOk();
        $this->endSession();

        $this->withCookie($this->recallerName(), $this->recaller)
            ->getJson('/api/auth/me')
            ->assertJsonPath('user.id', $this->earlier->id);
    }

    public function test_a_wrong_password_leaves_the_open_session_as_it_is(): void
    {
        $this->signIn($this->next, ['password' => 'wrong'])
            ->assertUnprocessable()
            ->assertCookieMissing($this->recallerName());

        $this->getJson('/api/auth/me')->assertJsonPath('user.id', $this->earlier->id);
    }

    public function test_google_signs_in_the_next_person_too(): void
    {
        config(['services.google.client_id' => 'test-google-client-id']);
        Socialite::fake('google', SocialiteUser::fake(['id' => 'google-1', 'email' => $this->next->email, 'email_verified' => true]));

        $this->get('/auth/google/redirect?redirect=/app/profile')->assertRedirect('https://socialite.fake/google/authorize');
        $this->withSession(['left_by' => 'the earlier person'])
            ->get('/auth/google/callback')
            ->assertRedirect('/app/profile')
            ->assertSessionMissing('left_by');

        $this->assertAuthenticatedAs($this->next);
    }

    public function test_a_refusal_after_google_is_read_on_the_sign_in_page_and_leaves_the_open_session_as_it_is(): void
    {
        config(['services.google.client_id' => 'test-google-client-id']);
        Socialite::fake('google', SocialiteUser::fake(['id' => 'google-1', 'email' => 'unknown@example.com', 'email_verified' => true]));

        $this->get('/auth/google/callback')->assertRedirect('/app/login?error=google_account_not_found');

        $this->get('/app/login?error=google_account_not_found')->assertOk()->assertViewIs('app');
        $this->assertAuthenticatedAs($this->earlier);
    }

    /**
     * @param  array<string, mixed>  $input
     */
    private function signIn(User $user, array $input = []): TestResponse
    {
        return $this->postJson('/login', ['email' => $user->email, 'password' => 'password', ...$input]);
    }

    private function endSession(): void
    {
        $this->flushSession();
        Auth::forgetGuards();
        Cookie::flushQueuedCookies();
    }

    private function recallerName(): string
    {
        return Auth::guard('web')->getRecallerName();
    }
}
