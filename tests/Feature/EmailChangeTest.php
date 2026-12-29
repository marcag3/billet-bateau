<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\ProgramInvitation;
use App\Models\User;
use App\Notifications\ConfirmNewEmailNotification;
use App\Notifications\EmailChangeRequestedNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * The new address of a staff account waits until its holder, signed in to that account, uses the emailed link.
 */
class EmailChangeTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    protected function setUp(): void
    {
        parent::setUp();

        Notification::fake();
        $this->freezeSecond();
        $this->user = User::factory()->create([
            'name' => 'John',
            'email' => 'john@example.com',
            'email_verified_at' => now()->subYear(),
        ]);
    }

    public function test_account_keeps_its_address_until_the_new_one_is_confirmed(): void
    {
        $this->requestChange('Jane@Example.com')
            ->assertOk()
            ->assertJsonPath('user.name', 'Jane')
            ->assertJsonPath('user.email', 'john@example.com')
            ->assertJsonPath('user.pending_email', 'jane@example.com');

        $this->getJson('/api/auth/me')
            ->assertJsonPath('user.email', 'john@example.com')
            ->assertJsonPath('user.pending_email', 'jane@example.com');
        $this->assertSame('john@example.com', $this->user->refresh()->email);
    }

    public function test_link_goes_to_the_new_address_and_a_notice_to_the_old_one(): void
    {
        $this->requestChange('jane@example.com', ['Accept-Language' => 'en'])->assertOk();

        Notification::assertCount(2);
        Notification::assertSentOnDemand(
            ConfirmNewEmailNotification::class,
            fn (ConfirmNewEmailNotification $notification, array $channels, AnonymousNotifiable $to): bool => $to->routes['mail'] === 'jane@example.com'
                && $notification->locale === 'en',
        );
        Notification::assertSentOnDemand(
            EmailChangeRequestedNotification::class,
            fn (EmailChangeRequestedNotification $notification, array $channels, AnonymousNotifiable $to): bool => $to->routes['mail'] === 'john@example.com'
                && $notification->newEmail === 'jane@example.com'
                && $notification->locale === 'en',
        );
    }

    public function test_confirmation_applies_the_new_address_once(): void
    {
        $token = $this->requestToken('jane@example.com');

        $this->confirm($token)
            ->assertOk()
            ->assertJsonPath('user.email', 'jane@example.com')
            ->assertJsonPath('user.pending_email', null);

        $this->user->refresh();
        $this->assertSame('jane@example.com', $this->user->email);
        $this->assertTrue(now()->equalTo($this->user->email_verified_at));
        $this->assertLinkIsRefused($token);
    }

    public function test_opening_the_link_changes_nothing(): void
    {
        $token = $this->requestToken('jane@example.com');

        $this->get("/app/confirm-email/{$token}")->assertOk()->assertSee('app-root', escape: false);
        Auth::forgetGuards();
        $this->get("/app/confirm-email/{$token}")->assertOk()->assertSee('app-root', escape: false);

        $this->assertSame('john@example.com', $this->user->refresh()->email);
    }

    public function test_link_needs_the_session_of_the_account(): void
    {
        $token = $this->requestToken('jane@example.com');
        $other = User::factory()->create(['email' => 'other@example.com']);

        Auth::forgetGuards();
        $this->confirm($token)->assertUnauthorized();
        $this->flushSession();
        $this->actingAs($other);
        $this->assertLinkIsRefused($token);

        $this->assertSame('other@example.com', $other->refresh()->email);
        $this->assertSame('john@example.com', $this->user->refresh()->email);
    }

    public function test_link_expires(): void
    {
        $token = $this->requestToken('jane@example.com');

        $this->travel(61)->minutes();

        $this->getJson('/api/auth/me')->assertJsonPath('user.pending_email', null);
        $this->assertLinkIsRefused($token);
        $this->assertSame('john@example.com', $this->user->refresh()->email);
    }

    public function test_newer_request_replaces_the_older_one(): void
    {
        $older = $this->requestToken('typo@example.com');
        $newer = $this->requestToken('jane@example.com');

        $this->assertLinkIsRefused($older);
        $this->confirm($newer)->assertOk()->assertJsonPath('user.email', 'jane@example.com');
    }

    public function test_changing_the_password_cancels_the_request(): void
    {
        $token = $this->requestToken('jane@example.com');

        $this->putJson('/api/auth/password', [
            'current_password' => 'password',
            'password' => 'new-secure-password',
            'password_confirmation' => 'new-secure-password',
        ])->assertOk();

        $this->assertLinkIsRefused($token);
    }

    public function test_resetting_the_password_cancels_the_request(): void
    {
        $token = $this->requestToken('jane@example.com');
        Auth::forgetGuards();

        $this->postJson('/reset-password', [
            'token' => Password::createToken($this->user),
            'email' => 'john@example.com',
            'password' => 'new-secure-password',
            'password_confirmation' => 'new-secure-password',
        ])->assertOk();

        // The reset ended the session: they sign in again.
        $this->flushSession();
        $this->actingAs($this->user->refresh());
        $this->assertLinkIsRefused($token);
    }

    public function test_address_taken_since_the_request_is_refused(): void
    {
        $token = $this->requestToken('jane@example.com');
        User::factory()->create(['email' => 'jane@example.com']);

        $this->confirm($token)
            ->assertJsonValidationErrors(['email' => 'Another account already uses this address.']);

        $this->assertSame('john@example.com', $this->user->refresh()->email);
    }

    public function test_address_invited_since_the_request_is_refused(): void
    {
        $token = $this->requestToken('jane@example.com');
        ProgramInvitation::query()->create([
            'program_id' => Program::factory()->create()->id,
            'invited_by_user_id' => User::factory()->create()->id,
            'email' => 'jane@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', Str::random()),
            'expires_at' => now()->addDay(),
        ]);

        $this->confirm($token)
            ->assertJsonValidationErrors(['email' => 'This email address has a pending program invitation.']);

        $this->assertSame('john@example.com', $this->user->refresh()->email);
    }

    public function test_changing_only_the_name_or_the_capitals_sends_nothing(): void
    {
        $this->actingAs($this->user)
            ->putJson('/api/auth/profile', ['name' => 'Johnny', 'email' => 'JOHN@example.com'])
            ->assertOk()
            ->assertJsonPath('user.name', 'Johnny')
            ->assertJsonPath('user.email', 'john@example.com')
            ->assertJsonPath('user.pending_email', null);

        Notification::assertNothingSent();
    }

    public function test_requests_are_limited(): void
    {
        for ($attempt = 1; $attempt <= 5; $attempt++) {
            $this->requestChange("jane{$attempt}@example.com")->assertOk();
        }

        $this->requestChange('jane6@example.com')->assertJsonValidationErrors(['email']);

        Notification::assertCount(10);
    }

    /**
     * @param  array<string, string>  $headers
     */
    private function requestChange(string $email, array $headers = []): TestResponse
    {
        return $this->actingAs($this->user)->putJson('/api/auth/profile', [
            'name' => 'Jane',
            'email' => $email,
            'current_password' => 'password',
        ], $headers);
    }

    private function requestToken(string $email): string
    {
        $this->requestChange($email)->assertOk();

        $url = Notification::sent(new AnonymousNotifiable, ConfirmNewEmailNotification::class)->last()->url;
        $this->assertStringStartsWith(url('/app/confirm-email').'/', $url);

        return Str::afterLast($url, '/');
    }

    private function confirm(string $token): TestResponse
    {
        return $this->postJson('/api/auth/email/confirm', ['token' => $token], ['Accept-Language' => 'en']);
    }

    private function assertLinkIsRefused(string $token): void
    {
        $this->confirm($token)->assertJsonValidationErrors(['token']);
    }
}
