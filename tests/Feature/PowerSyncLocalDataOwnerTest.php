<?php

namespace Tests\Feature;

use App\Models\Boat;
use App\Models\Program;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * On a shared tablet, someone may sign in while the local data of the person before is still open, in this tab, in
 * another one, or behind the page of Google. Only the server knows whose session it is when a request arrives.
 */
class PowerSyncLocalDataOwnerTest extends TestCase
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
        return ['X-Local-Data-Owner' => (string) $owner->getKey()];
    }
}
