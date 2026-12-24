<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\Program;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Route;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Route as Router;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * A customer account never opens the staff application, its API or PowerSync.
 */
class CustomerIsolationTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_signed_in_customer_is_refused_on_every_staff_route(): void
    {
        $user = User::factory()->create(['email' => 'same@example.com']);
        Program::factory()->withOwner($user)->create();
        // Not actingAs(): it would also make `customer` the default guard, which the application never does.
        Auth::guard('customer')->login(Customer::factory()->create(['email' => 'same@example.com']));

        $staffRoutes = collect(Router::getRoutes()->getRoutes())
            ->filter(static fn (Route $route): bool => in_array('auth:sanctum', $route->gatherMiddleware(), true));

        $uris = $staffRoutes->map(static fn (Route $route): string => $route->uri());
        $this->assertContains('api/powersync/credentials', $uris);
        $this->assertContains('api/powersync/upload', $uris);

        foreach ($staffRoutes as $route) {
            $uri = preg_replace('/\{[^}]+\}/', strtolower((string) Str::ulid()), $route->uri());

            $this->json($route->methods()[0], '/'.$uri)->assertUnauthorized();
        }

        $this->get('/app/programs')->assertRedirect('/app/login');
        $this->getJson('/api/auth/me')->assertJsonMissing(['email' => 'same@example.com']);
        $this->assertTrue(Auth::guard('customer')->check());
    }

    public function test_staff_and_customer_share_a_browser_without_mixing(): void
    {
        $user = User::factory()->create();
        $customer = Customer::factory()->create();
        Auth::guard('web')->login($user);
        Auth::guard('customer')->login($customer);

        $this->getJson('/api/auth/me')->assertOk()->assertJsonFragment(['email' => $user->email]);
        $this->getJson('/api/customer/session')->assertJsonPath('customer.email', $customer->email);

        $this->deleteJson('/api/customer/session')->assertNoContent();

        $this->getJson('/api/customer/session')->assertJsonPath('customer', null);
        $this->getJson('/api/auth/me')->assertOk()->assertJsonFragment(['email' => $user->email]);
    }

    public function test_staff_are_not_customers(): void
    {
        $this->actingAs(User::factory()->create())
            ->getJson('/api/customer/session')
            ->assertExactJson(['customer' => null]);
    }
}
