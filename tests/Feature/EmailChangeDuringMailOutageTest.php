<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Mime\Email;
use Tests\Support\SendsQueuedEmails;
use Tests\TestCase;

/**
 * The profile is saved at once. Both emails wait for the mail server, and a link only leaves while its request stands.
 */
class EmailChangeDuringMailOutageTest extends TestCase
{
    use RefreshDatabase;
    use SendsQueuedEmails;

    private const string LINK = '~/app/confirm-email/([A-Za-z0-9]{64})~';

    private User $user;

    protected function setUp(): void
    {
        parent::setUp();

        $this->freezeSecond();
        $this->user = User::factory()->create(['name' => 'John', 'email' => 'john@example.com']);
        $this->stopMailServer();
    }

    public function test_the_profile_is_saved_and_the_link_works_once_the_mail_server_is_back(): void
    {
        $this->requestChange('jane@example.com');
        $this->assertSame('Jane', $this->user->refresh()->name);
        $this->runDueJobs();
        $this->assertDatabaseCount('jobs', 2);
        $this->assertQueueHoldsNoToken();

        $this->startMailServer();
        $this->travel(20)->minutes();
        $this->runDueJobs();

        $this->assertDatabaseEmpty('jobs');
        $this->assertCount(1, $this->emailsTo('john@example.com'));
        [$email] = $this->emailsTo('jane@example.com');
        $this->assertStringContainsString('40 minutes', (string) $email->getTextBody());
        $this->confirm($email)->assertOk()->assertJsonPath('user.email', 'jane@example.com');
    }

    /**
     * @param  callable(self): mixed  $end
     */
    #[DataProvider('ends')]
    public function test_a_request_that_no_longer_stands_sends_no_link(callable $end): void
    {
        $this->requestChange('jane@example.com');
        $this->runDueJobs();
        $end($this);
        $this->startMailServer();
        $this->travel(5)->minutes();

        $this->runDueJobs();

        $this->assertSame([], $this->emailsTo('jane@example.com'));
        $this->assertCount(1, $this->emailsTo('john@example.com'), 'The holder of the account still learns of it.');
        $this->assertDatabaseEmpty('jobs');
    }

    /**
     * @return array<string, array{callable(self): mixed}>
     */
    public static function ends(): array
    {
        return [
            'cancelled by a new password' => [static fn (self $test) => $test->putJson('/api/auth/password', [
                'current_password' => 'password', 'password' => 'new-secure-password', 'password_confirmation' => 'new-secure-password',
            ])->assertOk()],
            'confirmed' => [static fn (self $test) => $test->user->refresh()->forceFill(User::NO_PENDING_EMAIL)->save()],
            'expired' => [static fn (self $test) => $test->travel(61)->minutes()],
        ];
    }

    public function test_a_newer_request_replaces_the_older_one(): void
    {
        $this->requestChange('typo@example.com');
        $this->travel(1)->minutes();
        $this->requestChange('jane@example.com');
        $this->startMailServer();

        $this->runDueJobs();

        $this->assertSame([], $this->emailsTo('typo@example.com'));
        $this->assertCount(1, $this->emailsTo('jane@example.com'));
        $this->confirm($this->emailsTo('jane@example.com')[0])->assertOk();
    }

    public function test_the_same_address_asked_twice_gets_the_link_of_the_last_request(): void
    {
        $this->requestChange('jane@example.com');
        $this->travel(1)->minutes();
        $this->requestChange('jane@example.com');
        $this->startMailServer();

        $this->runDueJobs();

        $this->assertCount(1, $this->emailsTo('jane@example.com'));
        $this->confirm($this->emailsTo('jane@example.com')[0])->assertOk();
    }

    private function requestChange(string $email): void
    {
        $this->actingAs($this->user->refresh())
            ->putJson('/api/auth/profile', ['name' => 'Jane', 'email' => $email, 'current_password' => 'password'])
            ->assertOk()
            ->assertJsonPath('user.pending_email', $email);
    }

    private function confirm(Email $email): TestResponse
    {
        return $this->postJson('/api/auth/email/confirm', ['token' => $this->tokenIn($email, self::LINK)]);
    }
}
