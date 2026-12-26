<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class InstallSetupFlowTest extends TestCase
{
    use RefreshDatabase;

    public function test_setup_status_reports_install_required_when_no_users_exist(): void
    {
        $response = $this->getJson('/setup/status');

        $response
            ->assertOk()
            ->assertJson([
                'install_required' => true,
            ]);
    }

    public function test_setup_status_reports_installed_when_user_exists(): void
    {
        User::factory()->create();

        $response = $this->getJson('/setup/status');

        $response
            ->assertOk()
            ->assertJson([
                'install_required' => false,
            ]);
    }

    public function test_guest_can_complete_setup_without_being_authenticated(): void
    {
        $response = $this->postJson('/setup', [
            'organization_name' => 'Acme Transport',
            'email' => 'admin@example.com',
            'password' => 'Password123!',
            'password_confirmation' => 'Password123!',
        ]);

        $response
            ->assertOk()
            ->assertJsonPath('user.email', 'admin@example.com');

        $this->assertGuest();
        $this->assertDatabaseHas('users', [
            'email' => 'admin@example.com',
            'name' => 'Administrator',
        ]);
        $this->assertDatabaseHas('app_settings', [
            'key' => 'organization_name',
            'value' => 'Acme Transport',
        ]);
    }

    public function test_setup_submit_is_blocked_once_application_is_installed(): void
    {
        User::factory()->create();

        $response = $this->postJson('/setup', [
            'organization_name' => 'Acme Transport',
            'email' => 'admin@example.com',
            'password' => 'Password123!',
            'password_confirmation' => 'Password123!',
        ], ['Accept-Language' => 'fr']);

        $response
            ->assertStatus(409)
            ->assertJson([
                'message' => "L'application est déjà installée.",
            ]);
    }

    public function test_login_endpoint_is_blocked_until_setup_is_completed(): void
    {
        $response = $this->postJson('/login', [
            'email' => 'admin@example.com',
            'password' => 'Password123!',
        ]);

        $response
            ->assertStatus(423)
            ->assertJson([
                'message' => 'Setup is required before signing in.',
            ]);
    }

    public function test_guest_login_page_redirects_to_setup_until_installed(): void
    {
        $response = $this->get('/app/login');

        $response->assertRedirect(route('app.setup'));
    }

    public function test_guest_setup_page_is_still_accessible_after_install_to_boot_spa(): void
    {
        User::factory()->create();

        $response = $this->get('/app/setup');

        $response
            ->assertOk()
            ->assertSee('app-root', escape: false);
    }

    public function test_the_app_is_installed_as_soon_as_a_user_exists(): void
    {
        $this->get('/app/login')->assertRedirect(route('app.setup'));
        $this->getJson('/setup/status')->assertJson(['install_required' => true]);

        User::factory()->create();

        $this->getJson('/setup/status')->assertJson(['install_required' => false]);
        $this->postSetup()->assertConflict();
        $this->get('/app/login')->assertOk();
        $this->assertDatabaseCount('users', 1);
    }

    public function test_a_stored_negative_answer_is_ignored(): void
    {
        Cache::forever('app.installed', false);
        User::factory()->create();

        $this->getJson('/setup/status')->assertJson(['install_required' => false]);
        $this->postSetup()->assertConflict();
        $this->get('/app/login')->assertOk();
        $this->assertDatabaseCount('users', 1);
    }

    public function test_setup_follows_the_database_when_it_was_emptied(): void
    {
        $user = User::factory()->create();
        $this->get('/app/login')->assertOk();
        $user->delete();

        $this->getJson('/setup/status')->assertJson(['install_required' => true]);
        $this->postSetup()->assertOk();
        $this->postSetup()->assertConflict();
    }

    public function test_an_installed_app_does_not_query_the_database_on_each_request(): void
    {
        User::factory()->create();
        $this->get('/app/login')->assertOk();

        DB::enableQueryLog();
        $this->get('/app/login')->assertOk();

        $this->assertSame([], DB::getQueryLog());
    }

    private function postSetup(): TestResponse
    {
        return $this->postJson('/setup', [
            'organization_name' => 'Acme Transport',
            'email' => 'admin@example.com',
            'password' => 'Password123!',
            'password_confirmation' => 'Password123!',
        ]);
    }
}
