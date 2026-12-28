<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Auth\Middleware\RedirectIfAuthenticated;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\JsonResponse;
use Illuminate\Routing\Route;
use Illuminate\Routing\Router;
use ReflectionMethod;
use ReflectionNamedType;
use Spatie\LaravelData\Contracts\ResponsableData;
use Tests\TestCase;

/**
 * The app takes a success that is not JSON for the login page of a Wi-Fi, and says that the server is out of reach.
 */
class JsonAnswerTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_controller_that_the_app_calls_promises_json(): void
    {
        // They give a page, or send the browser to another one.
        $pages = ['auth/google/callback', 'auth/google/redirect', 'programs/{identifier}', '{fallbackPlaceholder}'];

        $withoutJson = array_filter($this->routes(), fn (Route $route): bool => ! $this->answersJson($route));

        $this->assertEqualsCanonicalizing($pages, array_values(array_map(fn (Route $route): string => $route->uri(), $withoutJson)));
    }

    /**
     * `guest` sends whoever is signed in to the page of the app, before the controller.
     */
    public function test_no_json_route_is_for_guests_only(): void
    {
        $router = $this->app->make(Router::class);
        $jsonRoutes = array_filter($this->routes(), $this->answersJson(...));

        $this->assertNotEmpty($jsonRoutes);
        foreach ($jsonRoutes as $route) {
            $this->assertNotContains(RedirectIfAuthenticated::class, $router->gatherRouteMiddleware($route), $route->uri());
        }
    }

    public function test_someone_can_sign_in_while_another_session_is_still_open(): void
    {
        [$earlier, $next] = User::factory()->count(2)->create();

        $this->actingAs($earlier)
            ->postJson('/login', ['email' => $next->email, 'password' => 'password'])
            ->assertOk()
            ->assertJsonPath('user.id', $next->id);

        $this->getJson('/api/auth/me')->assertJsonPath('user.id', $next->id);
    }

    public function test_a_wrong_password_leaves_the_open_session_as_it_is(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)
            ->postJson('/login', ['email' => $user->email, 'password' => 'wrong'])
            ->assertUnprocessable();

        $this->getJson('/api/auth/me')->assertJsonPath('user.id', $user->id);
    }

    /**
     * @return list<Route> those of the controllers of the app
     */
    private function routes(): array
    {
        return array_values(array_filter(
            $this->app->make(Router::class)->getRoutes()->getRoutes(),
            static fn (Route $route): bool => str_starts_with((string) $route->getControllerClass(), 'App\\Http\\Controllers\\'),
        ));
    }

    private function answersJson(Route $route): bool
    {
        $method = $route->getActionMethod() === $route->getControllerClass() ? '__invoke' : $route->getActionMethod();
        $type = (new ReflectionMethod((string) $route->getControllerClass(), $method))->getReturnType();

        return $type instanceof ReflectionNamedType
            && (is_a($type->getName(), JsonResponse::class, true) || is_a($type->getName(), ResponsableData::class, true));
    }
}
