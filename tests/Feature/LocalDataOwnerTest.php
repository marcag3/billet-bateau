<?php

namespace Tests\Feature;

use App\Http\Middleware\EnsureLocalDataOwner;
use App\Models\Boat;
use App\Models\Program;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Route as RoutingRoute;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * On a shared tablet, someone may sign in while the local data of the person before is still open, in this tab, in
 * another one, or behind the page of Google. Only the server knows whose session it is when a request arrives.
 */
class LocalDataOwnerTest extends TestCase
{
    use RefreshDatabase;

    private User $earlier;

    private User $next;

    private Boat $boat;

    protected function setUp(): void
    {
        parent::setUp();

        [$this->earlier, $this->next] = User::factory()->count(2)->create();
        // Both may change this boat: only the owner of the data tells them apart.
        $program = Program::factory()->withOwner($this->earlier)->create();
        $program->users()->attach($this->next, ['role' => 'admin']);
        $this->boat = Boat::factory()->create(['program_id' => $program->getKey(), 'name' => 'Rabaska']);
    }

    public function test_the_changes_of_the_person_before_are_refused_whole_under_the_session_of_the_next_one(): void
    {
        $this->uploadFrom($this->earlier)->assertConflict()->assertJsonMissingPath('results');

        $this->assertSame('Rabaska', $this->boat->refresh()->name);
        $this->assertDatabaseEmpty('upload_journal');
    }

    public function test_the_local_data_of_the_person_before_get_no_token_of_the_next_one(): void
    {
        $this->actingAs($this->next)
            ->getJson('/api/powersync/credentials', $this->ownedBy($this->earlier))
            ->assertConflict()
            ->assertJsonMissingPath('token');
    }

    public function test_the_owner_of_the_local_data_exchanges_it(): void
    {
        $this->uploadFrom($this->next)->assertOk()->assertJsonPath('results.0.status', 'applied');
        $this->getJson('/api/powersync/credentials', $this->ownedBy($this->next))->assertOk();

        $this->assertDatabaseHas('upload_journal', ['user_id' => $this->next->getKey()]);
    }

    public function test_an_app_that_does_not_say_whose_data_it_holds_yet_still_exchanges_it(): void
    {
        $this->uploadFrom(null)->assertOk()->assertJsonPath('results.0.status', 'applied');
        $this->getJson('/api/powersync/credentials')->assertOk();
    }

    public function test_the_profile_that_the_person_before_saves_is_not_written_on_the_account_of_the_next_one(): void
    {
        $this->actingAs($this->next)
            ->putJson('/api/auth/profile', ['name' => 'Alex', 'email' => $this->next->email], [...$this->ownedBy($this->earlier), 'Accept-Language' => 'fr'])
            ->assertConflict()
            ->assertJsonPath('message', "Quelqu'un d'autre s'est connecté sur cet appareil : rien n'a été changé.");

        $this->assertSame($this->next->name, $this->next->fresh()->name);
    }

    public function test_the_sign_out_of_the_person_before_leaves_the_session_of_the_next_one_open(): void
    {
        $this->signIn($this->next);

        $this->postJson('/logout', [], $this->ownedBy($this->earlier))->assertConflict();

        Auth::forgetGuards();
        $this->getJson('/api/auth/me')->assertJsonPath('user.id', $this->next->getKey());
    }

    public function test_an_app_that_knows_nobody_changes_nothing_for_the_person_signed_in(): void
    {
        $this->actingAs($this->next)
            ->putJson('/api/auth/profile', ['name' => 'Alex', 'email' => $this->next->email], [EnsureLocalDataOwner::HEADER => ''])
            ->assertConflict();
    }

    /**
     * The app says whom each request is for: a new route has to read it.
     */
    public function test_every_request_of_staff_is_refused_under_the_session_of_someone_else(): void
    {
        $unguarded = collect(Route::getRoutes()->getRoutes())
            ->filter(fn (RoutingRoute $route): bool => in_array('auth:sanctum', $route->gatherMiddleware(), true))
            // The page itself: the browser asks for it, without a header.
            ->reject(fn (RoutingRoute $route): bool => $route->uri() === 'app/{any?}')
            ->reject(fn (RoutingRoute $route): bool => in_array(EnsureLocalDataOwner::class, $route->gatherMiddleware(), true))
            ->map(fn (RoutingRoute $route): string => $route->uri());

        $this->assertSame([], $unguarded->values()->all());
    }

    private function signIn(User $user): void
    {
        $this->postJson('/login', ['email' => $user->email, 'password' => 'password'])->assertOk();
    }

    private function uploadFrom(?User $owner): TestResponse
    {
        return $this->actingAs($this->next)->postJson('/api/powersync/upload', [
            'client_id' => 'tablet',
            'crud' => [['op_id' => 1, 'op' => 'PATCH', 'type' => 'boats', 'id' => $this->boat->getKey(), 'data' => ['name' => 'Canoe']]],
        ], $owner === null ? [] : $this->ownedBy($owner));
    }

    /**
     * @return array<string, string>
     */
    private function ownedBy(User $owner): array
    {
        return [EnsureLocalDataOwner::HEADER => (string) $owner->getKey()];
    }
}
