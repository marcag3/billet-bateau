<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\ProgramInvitation;
use App\Models\User;
use App\Notifications\ProgramInvitationNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Queue\Events\JobQueueing;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Notification;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Tests\Support\SendsQueuedEmails;
use Tests\TestCase;

class ProgramInvitationTest extends TestCase
{
    use RefreshDatabase;
    use SendsQueuedEmails;

    public function test_non_owner_cannot_create_invitation(): void
    {
        Notification::fake();

        $owner = User::factory()->create();
        $admin = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $program->users()->attach((string) $admin->getAuthIdentifier(), ['role' => 'admin']);

        $this->actingAs($admin)
            ->postJson("/api/programs/{$program->id}/invitations", [
                'email' => 'new-admin@example.com',
            ])
            ->assertForbidden();

        Notification::assertNothingSent();
    }

    public function test_owner_can_create_invitation_and_notification_is_sent(): void
    {
        Notification::fake();

        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $this->actingAs($owner)
            ->postJson("/api/programs/{$program->id}/invitations", [
                'email' => 'New-Admin@example.com',
            ])
            ->assertCreated()
            ->assertJsonPath('data.email', 'new-admin@example.com');

        $this->assertDatabaseHas('program_invitations', [
            'program_id' => $program->id,
            'email' => 'new-admin@example.com',
            'role' => 'admin',
        ]);

        Notification::assertSentOnDemand(ProgramInvitationNotification::class, function (ProgramInvitationNotification $notification): bool {
            return strlen($notification->plainToken) === 64
                && $notification->locale === 'fr';
        });
    }

    public function test_the_invitation_is_kept_while_the_mail_server_is_down_and_its_email_leaves_later(): void
    {
        $this->stopMailServer();
        $this->invite('new-admin@example.com')->assertCreated();
        $this->assertDatabaseCount('jobs', 1);
        $this->assertQueueHoldsNoToken();

        // An outage of four hours.
        $start = now();
        while ($start->diffInHours(now()) < 4) {
            $this->runDueJobs();
            $this->assertDatabaseCount('jobs', 1);
            $this->travel(10)->minutes();
        }
        $this->assertGreaterThan(3, DB::table('jobs')->value('attempts'));

        $this->startMailServer();
        $this->travel(1)->hours();
        $this->runDueJobs();

        $this->assertDatabaseEmpty('jobs');
        [$email] = $this->emailsTo('new-admin@example.com');
        $token = $this->tokenIn($email, '~/app/invite/([A-Za-z0-9]{64})~');
        $this->getJson("/invite/{$token}")->assertOk()->assertJsonPath('data.email', 'new-admin@example.com');
    }

    public function test_an_invitation_of_a_program_deleted_before_its_email_leaves_sends_nothing(): void
    {
        config(['queue.default' => 'database']);
        $this->invite('new-admin@example.com')->assertCreated();
        Program::query()->sole()->delete();

        $this->runDueJobs();

        $this->assertDatabaseEmpty('jobs');
        $this->assertDatabaseEmpty('failed_jobs');
        $this->assertSame([], $this->emailsTo('new-admin@example.com'));
    }

    public function test_an_invitation_revoked_before_its_email_leaves_sends_nothing(): void
    {
        config(['queue.default' => 'database']);
        Notification::fake();
        $this->invite('new-admin@example.com')->assertCreated();
        ProgramInvitation::query()->sole()->update(['revoked_at' => now()]);

        $this->runDueJobs();

        $this->assertDatabaseEmpty('jobs');
        Notification::assertNothingSent();
    }

    public function test_an_invitation_whose_email_cannot_be_queued_changes_nothing(): void
    {
        config(['queue.default' => 'database']);
        $earlier = ProgramInvitation::factory()->pending()->create(['email' => 'new-admin@example.com']);
        Event::listen(JobQueueing::class, static fn () => throw new RuntimeException('Server stopped.'));

        $this->invite('new-admin@example.com', $earlier->program)->assertServerError();

        $this->assertTrue(ProgramInvitation::query()->sole()->isPending());
    }

    public function test_owner_invitation_uses_submitted_locale_for_notification(): void
    {
        Notification::fake();

        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $this->actingAs($owner)
            ->postJson("/api/programs/{$program->id}/invitations", [
                'email' => 'fr-admin@example.com',
                'locale' => 'fr',
            ])
            ->assertCreated();

        Notification::assertSentOnDemand(ProgramInvitationNotification::class, function (ProgramInvitationNotification $notification): bool {
            return $notification->locale === 'fr';
        });
    }

    public function test_program_invitation_notification_mail_renders_in_french_when_locale_fr(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create([
            'name' => 'Croisières',
        ]);

        $invitation = ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'admin@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', str_repeat('a', 64)),
            'expires_at' => now()->addDays(7),
        ]);
        $invitation->setRelation('program', $program);

        $mail = $this->toMail((new ProgramInvitationNotification($invitation, str_repeat('a', 64)))->locale('fr'));

        $this->assertStringContainsString('Croisières', (string) $mail->subject);
        $this->assertStringContainsString('invité à gérer', (string) $mail->subject);
        $this->assertSame('Accepter l\'invitation', (string) $mail->actionText);
        $this->assertTrue(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains($line, 'administrateur'),
            ),
        );
        $allLines = array_merge($mail->introLines, $mail->outroLines);
        $this->assertTrue(
            collect($allLines)->contains(
                static fn (string $line): bool => str_contains($line, 'expire'),
            ),
        );
    }

    public function test_program_invitation_notification_mail_renders_in_english_when_locale_en(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create([
            'name' => 'Harbor Tours',
        ]);

        $invitation = ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'admin@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', str_repeat('b', 64)),
            'expires_at' => now()->addDays(7),
        ]);
        $invitation->setRelation('program', $program);

        $mail = $this->toMail((new ProgramInvitationNotification($invitation, str_repeat('b', 64)))->locale('en'));

        $this->assertStringContainsString('Harbor Tours', (string) $mail->subject);
        $this->assertStringContainsString('invited to manage', (string) $mail->subject);
        $this->assertSame('Accept invitation', (string) $mail->actionText);
        $this->assertTrue(
            collect($mail->introLines)->contains(
                static fn (string $line): bool => str_contains($line, 'administrator'),
            ),
        );
        $allLines = array_merge($mail->introLines, $mail->outroLines);
        $this->assertTrue(
            collect($allLines)->contains(
                static fn (string $line): bool => str_contains($line, 'expires on'),
            ),
        );
    }

    public function test_cannot_invite_existing_program_member(): void
    {
        Notification::fake();

        $owner = User::factory()->create();
        $member = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $program->users()->attach((string) $member->getAuthIdentifier(), ['role' => 'admin']);

        $this->actingAs($owner)
            ->postJson("/api/programs/{$program->id}/invitations", [
                'email' => $member->email,
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['email']);

        Notification::assertNothingSent();
    }

    public function test_invite_preview_endpoint_returns_payload_for_valid_token(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $plain = str_repeat('a', 64);
        ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'preview@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->addDay(),
        ]);

        $this->getJson("/invite/{$plain}")
            ->assertOk()
            ->assertJsonPath('valid', true)
            ->assertJsonPath('data.email', 'preview@example.com')
            ->assertJsonPath('data.program_name', $program->name);
    }

    public function test_guest_can_accept_invitation_and_becomes_program_admin(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $plain = str_repeat('b', 64);
        ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'joiner@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->addDay(),
        ]);

        $this->postJson("/invite/{$plain}/accept", [
            'name' => 'Joiner User',
            'password' => 'Password123!',
            'password_confirmation' => 'Password123!',
        ])
            ->assertOk()
            ->assertJsonPath('user.email', 'joiner@example.com');

        $this->assertDatabaseHas('users', [
            'email' => 'joiner@example.com',
            'name' => 'Joiner User',
        ]);

        $joiner = User::query()->where('email', 'joiner@example.com')->firstOrFail();
        $this->assertNotNull($joiner->email_verified_at, 'The emailed link proves the address.');

        $this->assertDatabaseHas('program_user', [
            'program_id' => $program->id,
            'user_id' => $joiner->id,
            'role' => 'admin',
        ]);

        $this->assertDatabaseHas('program_invitations', [
            'program_id' => $program->id,
            'email' => 'joiner@example.com',
        ]);

        $invite = ProgramInvitation::query()->where('email', 'joiner@example.com')->firstOrFail();
        $this->assertNotNull($invite->accepted_at);
    }

    public function test_logged_in_user_with_wrong_email_cannot_accept(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $plain = str_repeat('c', 64);
        ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'target@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->addDay(),
        ]);

        $this->actingAs($intruder)
            ->postJson("/invite/{$plain}/accept", [])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['email']);
    }

    public function test_logged_in_user_with_matching_email_can_accept(): void
    {
        $owner = User::factory()->create();
        $joiner = User::factory()->unverified()->create([
            'email' => 'match@example.com',
        ]);
        $program = Program::factory()->withOwner($owner)->create();

        $plain = str_repeat('d', 64);
        ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'match@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->addDay(),
        ]);

        $this->actingAs($joiner)
            ->postJson("/invite/{$plain}/accept", [])
            ->assertOk();

        $this->assertNotNull($joiner->refresh()->email_verified_at);
        $this->assertDatabaseHas('program_user', [
            'program_id' => $program->id,
            'user_id' => $joiner->id,
            'role' => 'admin',
        ]);
    }

    public function test_guest_cannot_accept_when_account_already_exists(): void
    {
        User::factory()->create([
            'email' => 'exists@example.com',
        ]);

        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $plain = str_repeat('e', 64);
        ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'exists@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->addDay(),
        ]);

        $this->postJson("/invite/{$plain}/accept", [
            'name' => 'Nope',
            'password' => 'Password123!',
            'password_confirmation' => 'Password123!',
        ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['email']);
    }

    public function test_expired_invitation_cannot_be_accepted(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $plain = str_repeat('f', 64);
        ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'late@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->subMinute(),
        ]);

        $this->postJson("/invite/{$plain}/accept", [
            'name' => 'Late',
            'password' => 'Password123!',
            'password_confirmation' => 'Password123!',
        ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['token']);
    }

    public function test_accepted_invitation_cannot_be_reused(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $plain = str_repeat('g', 64);
        ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'reuse@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', $plain),
            'expires_at' => now()->addDay(),
            'accepted_at' => now(),
        ]);

        $this->postJson("/invite/{$plain}/accept", [
            'name' => 'Reuse',
            'password' => 'Password123!',
            'password_confirmation' => 'Password123!',
        ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['token']);
    }

    private function invite(string $email, ?Program $program = null): TestResponse
    {
        $owner = User::factory()->create();
        $program ??= Program::factory()->create();
        $program->users()->attach($owner, ['role' => 'owner']);

        return $this->actingAs($owner)->postJson("/api/programs/{$program->id}/invitations", ['email' => $email]);
    }
}
