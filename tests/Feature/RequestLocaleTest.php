<?php

namespace Tests\Feature;

use App\Models\Program;
use App\Models\ProgramInvitation;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

/**
 * The server answers in the language that the app sends in `Accept-Language`.
 */
class RequestLocaleTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @param  array<string, mixed>  $payload
     */
    #[DataProvider('refusedRequests')]
    public function test_refusal_follows_the_language_of_the_app(
        string $method,
        string $uri,
        array $payload,
        bool $signedIn,
        string $field,
        string $french,
        string $english,
    ): void {
        $owner = User::factory()->create(['email' => 'owner@example.com']);
        $program = Program::factory()->withOwner($owner)->create();
        $plainToken = Str::random(64);
        $pending = $this->invite($program, $owner, ['token_hash' => hash('sha256', $plainToken)]);
        $accepted = $this->invite($program, $owner, ['accepted_at' => now()]);
        $uri = strtr($uri, [
            '{program}' => $program->id,
            '{token}' => $plainToken,
            '{accepted}' => $accepted->id,
        ]);

        if ($signedIn) {
            $this->actingAs($owner);
        }

        foreach (['fr' => $french, 'en' => $english] as $locale => $message) {
            $this->json($method, $uri, $payload, ['Accept-Language' => $locale])
                ->assertUnprocessable()
                ->assertJsonPath('errors', fn (array $errors): bool => $errors[$field][0] === $message);
        }

        $this->assertNull($pending->refresh()->accepted_at);
        $this->assertSame('en', $this->app->getLocale());
    }

    /**
     * @return array<string, array{string, string, array<string, mixed>, bool, string, string, string}>
     */
    public static function refusedRequests(): array
    {
        return [
            'invite a member' => [
                'POST', '/api/programs/{program}/invitations', ['email' => 'owner@example.com'], true, 'email',
                'Cet utilisateur est déjà membre du programme.',
                'This user is already a member of the program.',
            ],
            'revoke an accepted invitation' => [
                'DELETE', '/api/programs/{program}/invitations/{accepted}', [], true, 'invitation',
                'Cette invitation ne peut pas être révoquée.',
                'This invitation cannot be revoked.',
            ],
            'transfer the ownership' => [
                'POST', '/api/programs/{program}/transfer-ownership', [], true, 'user_id',
                "Le champ membre de l'équipe est obligatoire.",
                'The user id field is required.',
            ],
            'accept an invitation' => [
                'POST', '/invite/{token}/accept',
                ['name' => 'Alex', 'password' => 'first-password', 'password_confirmation' => 'other-password'], false, 'password',
                'La confirmation du champ mot de passe ne correspond pas.',
                'The password field confirmation does not match.',
            ],
            'update the profile' => [
                'PUT', '/api/auth/profile', ['name' => 'Alex', 'email' => 'new@example.com', 'current_password' => 'wrong'], true, 'current_password',
                'Le mot de passe fourni est incorrect.',
                'The provided password is incorrect.',
            ],
            'change the password' => [
                'PUT', '/api/auth/password', ['password' => 'new-password', 'password_confirmation' => 'new-password'], true, 'current_password',
                'Le champ mot de passe actuel est obligatoire.',
                'The current password field is required.',
            ],
            'create a program' => [
                'POST', '/api/programs', ['address' => ['city' => str_repeat('a', 121)]], true, 'address.city',
                'Le champ ville ne peut pas dépasser 120 caractères.',
                'The address.city field must not be greater than 120 characters.',
            ],
            'forgot password' => [
                'POST', '/forgot-password', [], false, 'email',
                'Le champ courriel est obligatoire.',
                'The email field is required.',
            ],
        ];
    }

    #[DataProvider('failedRequests')]
    public function test_failure_follows_the_language_of_the_app(string $case, int $status, string $french, string $english): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $programId = $case === 'missing' ? (string) Str::ulid() : $program->id;

        if ($case !== 'signed out') {
            $this->actingAs($case === 'stranger' ? User::factory()->create() : $owner);
        }

        foreach (['fr' => $french, 'en' => $english] as $locale => $message) {
            $this->getJson("/api/programs/{$programId}/membership", ['Accept-Language' => $locale])
                ->assertStatus($status)
                ->assertJsonPath('message', $message);
        }
    }

    /**
     * @return array<string, array{string, int, string, string}>
     */
    public static function failedRequests(): array
    {
        return [
            'signed out' => ['signed out', 401, 'Votre session a expiré. Reconnectez-vous.', 'Unauthenticated.'],
            'not allowed' => ['stranger', 403, "Cette action n'est pas autorisée.", 'This action is unauthorized.'],
            'missing' => [
                'missing', 404,
                'Cet élément est introuvable sur le serveur. Il a peut-être été supprimé.',
                'This item was not found on the server. It may have been deleted.',
            ],
        ];
    }

    public function test_expired_csrf_token_follows_the_language_of_the_app(): void
    {
        $this->app['env'] = 'local';

        $this->postJson('/api/programs', [], ['Accept-Language' => 'fr', 'Origin' => config('app.url')])
            ->assertStatus(419)
            ->assertJsonPath('message', 'Votre session a expiré. Rechargez la page et réessayez.');
    }

    public function test_too_many_requests_follow_the_language_of_the_app(): void
    {
        User::factory()->create();

        foreach (range(1, 6) as $ignored) {
            $this->postJson('/forgot-password', ['email' => 'nobody@example.com'])->assertOk();
        }

        $this->postJson('/forgot-password', ['email' => 'nobody@example.com'], ['Accept-Language' => 'fr'])
            ->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertJsonPath('message', 'Trop de demandes. Réessayez plus tard.');
    }

    public function test_server_error_hides_its_cause_and_follows_the_language_of_the_app(): void
    {
        User::factory()->create();
        config(['app.debug' => false]);
        Password::shouldReceive('sendResetLink')->andThrow(new RuntimeException('SMTP is down'));

        $this->postJson('/forgot-password', ['email' => 'owner@example.com'], ['Accept-Language' => 'fr'])
            ->assertInternalServerError()
            ->assertExactJson(['message' => 'Erreur du serveur. Réessayez plus tard.']);
    }

    public function test_several_errors_are_summed_up_in_french(): void
    {
        $this->actingAs(User::factory()->create())
            ->putJson('/api/auth/password', [], ['Accept-Language' => 'fr'])
            ->assertUnprocessable()
            ->assertJsonPath('message', 'Le champ mot de passe actuel est obligatoire. (et 1 autre erreur)');
    }

    public function test_password_reset_mail_is_in_the_language_of_the_app(): void
    {
        User::factory()->create(['email' => 'owner@example.com']);

        $this->postJson('/forgot-password', ['email' => 'owner@example.com'], ['Accept-Language' => 'fr'])
            ->assertOk()
            ->assertJsonPath('message', 'Si un compte existe pour ce courriel, nous avons envoyé un lien pour réinitialiser le mot de passe.');

        $mail = Mail::mailer()->getSymfonyTransport()->messages()->sole()->getOriginalMessage();
        $html = html_entity_decode((string) $mail->getHtmlBody(), ENT_QUOTES);
        $this->assertSame('Réinitialisez votre mot de passe', $mail->getSubject());
        $this->assertStringContainsString('Vous recevez ce courriel', $html);
        $this->assertStringContainsString('Ce lien expirera dans 60 minutes.', $html);
        $this->assertStringContainsString("vous n'avez rien à faire", $html);
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    private function invite(Program $program, User $owner, array $attributes): ProgramInvitation
    {
        return ProgramInvitation::query()->create([
            'program_id' => $program->id,
            'invited_by_user_id' => $owner->id,
            'email' => 'guest@example.com',
            'role' => 'admin',
            'token_hash' => hash('sha256', Str::random(64)),
            'expires_at' => now()->addDays(7),
            ...$attributes,
        ]);
    }
}
