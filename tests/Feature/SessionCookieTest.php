<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\User;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Route as RoutingRoute;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cookie;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Http\Middleware\AuthenticateSession;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * The session as a browser sees it: a cookie, which the server hands out again with each answer. An earlier one may come
 * back with a late answer, or be kept by someone.
 */
class SessionCookieTest extends TestCase
{
    use RefreshDatabase;

    private string $sessions;

    protected function setUp(): void
    {
        parent::setUp();

        // Kept from one request to the next, unlike the attributes of the `array` driver, which leak between them.
        $this->sessions = storage_path('framework/testing/sessions-'.uniqid());
        File::ensureDirectoryExists($this->sessions);
        config(['session.driver' => 'file', 'session.files' => $this->sessions]);
        $this->withCredentials();
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->sessions);

        parent::tearDown();
    }

    /**
     * @return array<string, array{array<string, string>}>
     */
    public static function pages(): array
    {
        return [
            'from a page of the app' => [['Referer' => 'http://localhost/app/profile']],
            'without a referrer' => [[]],
        ];
    }

    /**
     * @param  array<string, string>  $headers
     */
    #[DataProvider('pages')]
    public function test_no_cookie_of_the_session_opens_it_after_the_sign_out(array $headers): void
    {
        $first = $this->signIn(User::factory()->create());

        $later = $this->sessionOf($this->send('GET', '/api/auth/me', $first, $headers)->assertOk());
        $this->send('POST', '/logout', $later, $headers)->assertNoContent();

        $this->send('GET', '/api/auth/me', $first, $headers)->assertUnauthorized();
        $this->assertSame($first, $later);
    }

    /**
     * @param  array<string, string>  $headers
     */
    #[DataProvider('pages')]
    public function test_a_new_password_ends_the_other_sessions_of_the_account(array $headers): void
    {
        $user = User::factory()->create();
        [$here, $elsewhere] = [$this->signIn($user), $this->signIn($user)];
        $this->send('GET', '/api/auth/me', $elsewhere, $headers)->assertOk();

        $here = $this->sessionOf($this->send('PUT', '/api/auth/password', $here, $headers, [
            'current_password' => 'password',
            'password' => 'another-Passw0rd',
            'password_confirmation' => 'another-Passw0rd',
        ])->assertOk());

        $this->send('GET', '/api/auth/me', $elsewhere, $headers)->assertUnauthorized();
        $this->send('GET', '/api/auth/me', $here, $headers)->assertOk();
    }

    public function test_no_cookie_of_a_guest_opens_their_bookings_after_they_sign_out(): void
    {
        $customer = Customer::factory()->create();
        Route::middleware('web')->get('/testing/sign-in', fn () => Auth::guard('customer')->login($customer));
        $first = $this->sessionOf($this->send('GET', '/testing/sign-in'));
        $this->send('GET', '/api/customer/bookings', $first)->assertOk();

        $this->send('DELETE', '/api/customer/session', $first)->assertNoContent();

        $this->send('GET', '/api/customer/bookings', $first)->assertUnauthorized();
    }

    public function test_every_api_request_starts_the_session_once_with_its_protections(): void
    {
        $routes = collect(Route::getRoutes()->getRoutes())->filter(fn (RoutingRoute $route): bool => str_starts_with($route->uri(), 'api/'));
        $this->assertNotEmpty($routes);

        foreach ($routes as $route) {
            $middleware = Route::gatherRouteMiddleware($route);
            $ofSession = array_values(array_filter($middleware, fn (mixed $name): bool => is_string($name)
                && (str_contains($name, 'Sanctum\\Http') || in_array($name, [EncryptCookies::class, StartSession::class, PreventRequestForgery::class], true))));

            $this->assertSame([EncryptCookies::class, StartSession::class, PreventRequestForgery::class, AuthenticateSession::class], $ofSession, $route->uri());
        }
    }

    private function signIn(User $user): string
    {
        return $this->sessionOf($this->send('POST', '/login', null, [], ['email' => $user->email, 'password' => 'password'])->assertOk());
    }

    /**
     * @param  array<string, string>  $headers
     * @param  array<string, string>  $data
     */
    private function send(string $method, string $uri, ?string $session = null, array $headers = [], array $data = []): TestResponse
    {
        // Another request finds nothing in memory.
        $this->app['session']->forgetDrivers();
        $this->app->forgetInstance('session.store');
        Auth::forgetGuards();
        Cookie::flushQueuedCookies();
        $this->defaultCookies = $session === null ? [] : [config('session.cookie') => $session];

        return $this->json($method, $uri, $data, $headers);
    }

    private function sessionOf(TestResponse $response): string
    {
        return (string) $response->getCookie(config('session.cookie'))?->getValue();
    }
}
