<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Tests\Support\SendsQueuedEmails;
use Tests\TestCase;

class PasswordResetTest extends TestCase
{
    use RefreshDatabase;
    use SendsQueuedEmails;

    public function test_guest_can_load_forgot_password_spa_shell(): void
    {
        User::factory()->create();

        $response = $this->get('/app/forgot-password');

        $response
            ->assertOk()
            ->assertSee('app-root', escape: false);
    }

    public function test_send_link_for_existing_user_sends_notification(): void
    {
        Notification::fake();

        $user = User::factory()->create([
            'email' => 'john@example.com',
        ]);

        $response = $this->postJson('/forgot-password', [
            'email' => 'john@example.com',
        ]);

        $response
            ->assertOk()
            ->assertJsonPath(
                'message',
                'If an account exists for that email, we sent a password reset link.',
            );

        Notification::assertSentTo($user, ResetPassword::class);
    }

    public function test_the_link_leaves_once_the_mail_server_is_back(): void
    {
        User::factory()->create(['email' => 'john@example.com']);
        $this->stopMailServer();

        $known = $this->postJson('/forgot-password', ['email' => 'john@example.com'])->assertOk();
        $unknown = $this->postJson('/forgot-password', ['email' => 'unknown@example.com'])->assertOk();
        $this->assertSame($unknown->json(), $known->json());
        $this->runDueJobs();
        $this->assertDatabaseCount('jobs', 1);
        $this->assertQueueHoldsNoToken();

        // Within the minute that separates two links.
        $this->startMailServer();
        $this->travel(31)->seconds();
        $this->runDueJobs();

        $this->assertDatabaseEmpty('jobs');
        [$email] = $this->emailsTo('john@example.com');
        $this->postJson('/reset-password', [
            'token' => $this->tokenIn($email, '~/app/reset-password\?token=([a-f0-9]{64})~'),
            'email' => 'john@example.com',
            'password' => 'new-secure-password',
            'password_confirmation' => 'new-secure-password',
        ])->assertOk();
    }

    public function test_requests_made_during_an_outage_send_one_link(): void
    {
        User::factory()->create(['email' => 'john@example.com']);
        config(['queue.default' => 'database']);
        $this->postJson('/forgot-password', ['email' => 'john@example.com'])->assertOk();
        $this->postJson('/forgot-password', ['email' => 'john@example.com'])->assertOk();

        $this->runDueJobs();

        $this->assertDatabaseEmpty('jobs');
        $this->assertCount(1, $this->emailsTo('john@example.com'));
    }

    public function test_no_link_leaves_long_after_it_was_asked_for(): void
    {
        User::factory()->create(['email' => 'john@example.com']);
        config(['queue.default' => 'database']);
        $this->postJson('/forgot-password', ['email' => 'john@example.com'])->assertOk();

        $this->travel(61)->minutes();
        $this->runDueJobs();

        $this->assertDatabaseEmpty('jobs');
        $this->assertSame([], $this->emailsTo('john@example.com'));
    }

    public function test_send_link_for_unknown_email_returns_generic_success(): void
    {
        Notification::fake();

        User::factory()->create();

        $response = $this->postJson('/forgot-password', [
            'email' => 'unknown@example.com',
        ]);

        $response
            ->assertOk()
            ->assertJsonPath(
                'message',
                'If an account exists for that email, we sent a password reset link.',
            );

        Notification::assertNothingSent();
    }

    public function test_user_can_reset_password_with_valid_token_without_logging_in(): void
    {
        Notification::fake();

        $user = User::factory()->unverified()->create([
            'email' => 'john@example.com',
        ]);

        $this->postJson('/forgot-password', [
            'email' => 'John@Example.com',
        ])->assertOk();

        $token = null;

        Notification::assertSentTo($user, ResetPassword::class, function (ResetPassword $notification) use (&$token): bool {
            $token = $notification->token;

            return true;
        });

        $this->assertNotNull($token);

        $response = $this->postJson('/reset-password', [
            'token' => $token,
            'email' => 'JOHN@example.com',
            'password' => 'new-secure-password',
            'password_confirmation' => 'new-secure-password',
        ]);

        $response
            ->assertOk()
            ->assertJsonPath('message', 'Your password has been reset.');

        $user->refresh();

        $this->assertTrue(Hash::check('new-secure-password', (string) $user->password));
        $this->assertNotNull($user->email_verified_at, 'The emailed link proves the address.');
        $this->assertGuest();
        $this->getJson('/api/auth/me')->assertUnauthorized();
    }

    public function test_reset_with_invalid_token_is_rejected(): void
    {
        User::factory()->create([
            'email' => 'john@example.com',
        ]);

        $response = $this->postJson('/reset-password', [
            'token' => 'invalid-token',
            'email' => 'john@example.com',
            'password' => 'new-secure-password',
            'password_confirmation' => 'new-secure-password',
        ], ['Accept-Language' => 'fr']);

        $response
            ->assertUnprocessable()
            ->assertJsonPath('message', 'Ce lien de réinitialisation du mot de passe est invalide ou a expiré.');
    }

    public function test_forgot_password_requests_are_throttled(): void
    {
        Notification::fake();

        User::factory()->create([
            'email' => 'john@example.com',
        ]);

        for ($attempt = 0; $attempt < 6; $attempt++) {
            $this->postJson('/forgot-password', [
                'email' => 'john@example.com',
            ])->assertOk();
        }

        $this->postJson('/forgot-password', [
            'email' => 'john@example.com',
        ])->assertTooManyRequests();
    }
}
