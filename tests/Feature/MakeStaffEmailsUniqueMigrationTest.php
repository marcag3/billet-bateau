<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\ProgramInvitation;
use App\Models\User;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Tests\TestCase;

class MakeStaffEmailsUniqueMigrationTest extends TestCase
{
    use RefreshDatabase;

    public function test_existing_addresses_become_lowercase_and_unique(): void
    {
        $migration = $this->migration();
        $migration->down();
        $user = $this->userWithRawEmail('John@Example.com');

        $migration->up();

        $this->assertSame('john@example.com', $user->refresh()->email);
        $other = User::factory()->create();
        $this->expectException(UniqueConstraintViolationException::class);
        DB::table('users')->where('id', $other->id)->update(['email' => 'JOHN@example.com']);
    }

    public function test_shared_address_stops_the_migration_and_names_the_accounts_only(): void
    {
        $migration = $this->migration();
        $migration->down();
        $users = [$this->userWithRawEmail('john@example.com'), $this->userWithRawEmail('John@Example.com')];
        $unrelated = $this->userWithRawEmail('Jane@Example.com');

        try {
            $migration->up();
            $this->fail('The migration went through.');
        } catch (RuntimeException $exception) {
            $this->assertStringContainsString($users[0]->id, $exception->getMessage());
            $this->assertStringContainsString($users[1]->id, $exception->getMessage());
            $this->assertStringNotContainsString($unrelated->id, $exception->getMessage());
            $this->assertStringNotContainsStringIgnoringCase('@example.com', $exception->getMessage());
        }

        $this->assertSame('John@Example.com', $users[1]->refresh()->email);
        $this->assertSame('Jane@Example.com', $unrelated->refresh()->email);
    }

    public function test_accepted_invitation_verifies_the_address(): void
    {
        $migration = $this->migration();
        $migration->down();
        [$accepted, $waiting] = User::factory()->count(2)->unverified()->create();
        $program = Program::factory()->create();
        foreach ([[$accepted, now()], [$waiting, null]] as [$user, $acceptedAt]) {
            ProgramInvitation::query()->create([
                'program_id' => $program->id,
                'invited_by_user_id' => User::factory()->create()->id,
                'email' => $user->email,
                'role' => 'admin',
                'token_hash' => hash('sha256', $user->id),
                'expires_at' => now()->addDay(),
                'accepted_at' => $acceptedAt,
            ]);
        }

        $migration->up();

        $this->assertNotNull($accepted->refresh()->email_verified_at);
        $this->assertNull($waiting->refresh()->email_verified_at);
    }

    /** The model would store it in lowercase. */
    private function userWithRawEmail(string $email): User
    {
        $user = User::factory()->create();
        DB::table('users')->where('id', $user->id)->update(['email' => $email]);

        return $user;
    }

    private function migration(): Migration
    {
        return require database_path('migrations/2026_12_25_172255_make_staff_emails_unique_whatever_their_case.php');
    }
}
