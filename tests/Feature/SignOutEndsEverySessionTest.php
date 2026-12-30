<?php

namespace Tests\Feature;

use App\Models\Customer;
use App\Models\CustomerLink;
use App\Models\ProgramInvitation;
use App\Models\User;
use Closure;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use LogicException;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Support\RunsSimultaneousRequests;
use Tests\Support\SendsRequestsAsABrowser;
use Tests\TestCase;

/**
 * A device may leave several copies of its session on the server: those of the requests that woke it up together with only
 * « remember me », and that of a request that ends after the sign-out. None opens anything once the person signed out.
 */
class SignOutEndsEverySessionTest extends TestCase
{
    use RunsSimultaneousRequests {
        RunsSimultaneousRequests::tearDown as private truncateTables;
    }
    use SendsRequestsAsABrowser;

    private const string STAFF_PAGE = '/api/auth/me';

    private const string CUSTOMER_PAGE = '/api/customer/bookings';

    private User $staff;

    private Customer $customer;

    protected function setUp(): void
    {
        parent::setUp();

        $this->openSessionStore();
        $this->staff = User::factory()->create();
        $this->customer = Customer::factory()->create();
    }

    protected function tearDown(): void
    {
        $this->deleteSessionStore();
        $this->truncateTables();
    }

    public function test_the_sessions_that_remember_me_opened_together_all_end(): void
    {
        $awake = $this->withoutSession($this->signIn($this->staff, ['remember' => true]));
        $first = $this->cookiesAfter($this->sendWith($awake, 'GET', self::STAFF_PAGE)->assertOk(), $awake);
        $last = $this->cookiesAfter($this->sendWith($awake, 'GET', self::STAFF_PAGE)->assertOk(), $awake);
        $this->assertNotSame($first, $last);

        $left = $this->cookiesAfter($this->sendWith($last, 'POST', '/logout')->assertNoContent(), $last);

        $this->assertSame([], $this->sessionsThatOpen(self::STAFF_PAGE));
        $this->sendWith($first, 'GET', self::STAFF_PAGE)->assertUnauthorized();
        $this->sendWith($left, 'GET', self::STAFF_PAGE)->assertUnauthorized();
    }

    #[TestWith([false], 'with its session')]
    #[TestWith([true], 'with only « remember me »')]
    public function test_a_request_that_ends_after_the_sign_out_of_staff_leaves_no_open_session(bool $isWakingUp): void
    {
        $cookies = $this->signIn($this->staff, ['remember' => true]);

        $this->raceWithSignOut(
            self::request($this->sessionStore, 'GET', self::STAFF_PAGE, $this->encrypted($isWakingUp ? $this->withoutSession($cookies) : $cookies)),
            '/from "users"/',
            self::request($this->sessionStore, 'POST', '/logout', $this->encrypted($cookies)),
        );

        $this->assertSame([], $this->sessionsThatOpen(self::STAFF_PAGE));
        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertUnauthorized();
    }

    public function test_a_request_that_ends_after_the_sign_out_of_a_customer_leaves_them_no_open_session(): void
    {
        $cookies = $this->signInCustomer($this->signIn($this->staff));

        $this->raceWithSignOut(
            self::request($this->sessionStore, 'GET', self::CUSTOMER_PAGE, $this->encrypted($cookies)),
            '/from "customers"/',
            self::request($this->sessionStore, 'DELETE', '/api/customer/session', $this->encrypted($cookies)),
        );

        $this->assertSame([], $this->sessionsThatOpen(self::CUSTOMER_PAGE));
        // Staff did not sign out.
        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertOk();
    }

    public function test_a_request_that_ends_after_staff_signed_out_leaves_the_customer_of_the_browser_no_open_session_either(): void
    {
        $cookies = $this->signInCustomer($this->signIn($this->staff));

        $this->raceWithSignOut(
            self::request($this->sessionStore, 'GET', self::STAFF_PAGE, $this->encrypted($cookies)),
            '/from "users"/',
            self::request($this->sessionStore, 'POST', '/logout', $this->encrypted($cookies)),
        );

        $this->assertSame([], [...$this->sessionsThatOpen(self::STAFF_PAGE), ...$this->sessionsThatOpen(self::CUSTOMER_PAGE)]);
    }

    public function test_a_request_that_ends_after_someone_else_signed_in_does_not_bring_the_earlier_person_back(): void
    {
        $cookies = $this->signIn($this->staff, ['remember' => true]);
        $next = User::factory()->create();

        $this->raceWithSignOut(
            self::request($this->sessionStore, 'GET', self::STAFF_PAGE, $this->encrypted($cookies)),
            '/from "users"/',
            self::request($this->sessionStore, 'POST', '/login', $this->encrypted($cookies), ['email' => $next->email, 'password' => 'password']),
        );

        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertUnauthorized();
        $this->assertCount(1, $this->sessionsThatOpen(self::STAFF_PAGE));
    }

    public function test_a_sign_in_ends_the_copies_of_an_earlier_session_that_is_over(): void
    {
        $earlier = $this->signIn($this->staff, ['remember' => true]);
        // Signing out elsewhere ends « remember me » everywhere: the device no longer knows who was there.
        $this->sendWith($this->signIn($this->staff), 'POST', '/logout')->assertNoContent();
        $over = $this->withoutSession($earlier);
        $this->sendWith($over, 'GET', self::STAFF_PAGE)->assertUnauthorized();

        $this->signIn(User::factory()->create(), [], $over);

        $this->sendWith($earlier, 'GET', self::STAFF_PAGE)->assertUnauthorized();
    }

    #[TestWith([false], 'signed out elsewhere')]
    #[TestWith([true], 'password changed elsewhere')]
    public function test_an_account_created_from_an_invitation_ends_the_sign_in_of_the_person_before(bool $isPasswordChanged): void
    {
        $earlier = $this->signIn($this->staff, ['remember' => true]);
        // Either way « remember me » no longer opens anything, but its cookies are still in the browser.
        if ($isPasswordChanged) {
            $this->staff->update(['password' => 'another-Passw0rd']);
        } else {
            $this->sendWith($this->signIn($this->staff), 'POST', '/logout')->assertNoContent();
        }
        $over = $this->withoutSession($earlier);
        $token = str_repeat('a', 64);
        ProgramInvitation::factory()->pending()->create(['email' => 'new@example.com', 'token_hash' => hash('sha256', $token)]);

        $new = $this->cookiesAfter($this->sendWith($over, 'POST', "/invite/{$token}/accept", [
            'name' => 'New', 'password' => 'Password123!', 'password_confirmation' => 'Password123!',
        ])->assertOk(), $over);

        $this->assertArrayNotHasKey('sign_in_web', $new);
        $this->assertNotSame($earlier['sign_in_web'], $this->storedSession($new)['sign_in_web']);
        $this->sendWith($earlier, 'GET', self::STAFF_PAGE)->assertUnauthorized();
        $this->sendWith($new, 'GET', self::STAFF_PAGE)->assertOk()->assertJsonPath('user.email', 'new@example.com');
    }

    public function test_a_request_during_a_change_of_password_does_not_sign_the_device_out(): void
    {
        $cookies = $this->signIn($this->staff);
        $request = self::request($this->sessionStore, 'GET', '/api/auth/me', $this->encrypted($cookies));

        $succeeded = $this->race([
            self::pausedAt('/^update "users"/', self::request($this->sessionStore, 'PUT', '/api/auth/password', $this->encrypted($cookies), [
                'current_password' => 'password', 'password' => 'another-Passw0rd', 'password_confirmation' => 'another-Passw0rd',
            ])),
            // Refused: its session holds the password of before.
            self::pausedAt(null, static function () use ($request): void {
                try {
                    $request();
                } catch (LogicException) {
                    throw ValidationException::withMessages(['session' => 'Refused.']);
                }
            }),
        ]);

        $this->assertSame([true, false], $succeeded);
        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertOk();
    }

    public function test_the_other_devices_of_the_person_stay_signed_in(): void
    {
        $here = $this->signIn($this->staff, ['remember' => true]);
        $elsewhere = $this->signIn($this->staff, ['remember' => true]);

        $this->sendWith($here, 'POST', '/logout')->assertNoContent();

        $this->sendWith($elsewhere, 'GET', self::STAFF_PAGE)->assertOk();
    }

    public function test_the_person_can_sign_in_again_at_once(): void
    {
        $this->freezeTime();
        $first = $this->signIn($this->staff, ['remember' => true]);
        $left = $this->cookiesAfter($this->sendWith($first, 'POST', '/logout')->assertNoContent(), $first);

        $again = $this->signIn($this->staff, ['remember' => true], $left);

        $this->sendWith($again, 'GET', self::STAFF_PAGE)->assertOk();
        $this->sendWith($this->withoutSession($again), 'GET', self::STAFF_PAGE)->assertOk();
        $this->sendWith($first, 'GET', self::STAFF_PAGE)->assertUnauthorized();
    }

    /**
     * A page load that ends late puts the cookie of the earlier session back in the browser.
     */
    public function test_an_ended_session_that_comes_back_does_not_sign_out_whoever_is_remembered_since(): void
    {
        $earlier = $this->signIn($this->staff, ['remember' => true]);
        $next = User::factory()->create();
        $cookies = $this->signIn($next, ['remember' => true], $earlier);
        $name = config('session.cookie');

        $response = $this->sendWith([...$cookies, $name => $earlier[$name]], 'GET', self::STAFF_PAGE);

        $response->assertOk()->assertJsonPath('user.id', $next->id);
        $this->sendWith($this->cookiesAfter($response, $cookies), 'POST', '/logout')->assertNoContent();
        $this->assertSame([], $this->sessionsThatOpen(self::STAFF_PAGE));
    }

    public function test_an_ended_session_never_lives_longer_than_the_record_of_its_end(): void
    {
        $cookies = $this->signInCustomer($this->signIn($this->staff));
        $file = $this->sessionStore.'/sessions/'.$cookies[config('session.cookie')];
        $copy = (string) file_get_contents($file);
        $this->sendWith($cookies, 'DELETE', '/api/customer/session')->assertNoContent();
        file_put_contents($file, $copy);

        // A request of staff keeps the copy alive, and never asks who the customer is.
        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertOk();
        cache()->flush();

        $this->sendWith($cookies, 'GET', self::CUSTOMER_PAGE)->assertUnauthorized();
        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertOk();
    }

    public function test_a_session_from_before_the_sign_ins_were_recorded_stays_open_until_the_sign_out(): void
    {
        $cookies = $this->signIn($this->staff);
        $attributes = array_filter(
            $this->storedSession($cookies),
            static fn (string $key): bool => ! str_starts_with($key, 'sign_in_'),
            ARRAY_FILTER_USE_KEY,
        );
        file_put_contents($this->sessionStore.'/sessions/'.$cookies[config('session.cookie')], json_encode($attributes));

        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertOk();
        $this->sendWith($cookies, 'POST', '/logout')->assertNoContent();
        $this->sendWith($cookies, 'GET', self::STAFF_PAGE)->assertUnauthorized();
    }

    /**
     * @param  array<string, string>  $cookies
     * @return array<string, mixed>
     */
    private function storedSession(array $cookies): array
    {
        return (array) json_decode((string) file_get_contents($this->sessionStore.'/sessions/'.$cookies[config('session.cookie')]), true);
    }

    private function raceWithSignOut(Closure $request, string $pausedAt, Closure $signOut): void
    {
        $this->assertSame([true, true], $this->race([self::pausedAt($pausedAt, $request), self::pausedAt(null, $signOut)]));
    }

    /**
     * @param  array<string, mixed>  $input
     * @param  array<string, string>  $cookies
     * @return array<string, string>
     */
    private function signIn(User $user, array $input = [], array $cookies = []): array
    {
        $response = $this->sendWith($cookies, 'POST', '/login', ['email' => $user->email, 'password' => 'password', ...$input]);

        return $this->cookiesAfter($response->assertOk(), $cookies);
    }

    /**
     * @param  array<string, string>  $cookies
     * @return array<string, string>
     */
    private function signInCustomer(array $cookies): array
    {
        $token = Str::after(CustomerLink::issueUrl($this->customer->email, now()->addMinutes(10)), '#');
        $cookies = $this->cookiesAfter($this->sendWith($cookies, 'POST', '/api/customer/link/use', ['token' => $token])->assertOk(), $cookies);
        $this->sendWith($cookies, 'GET', self::CUSTOMER_PAGE)->assertOk();

        return $cookies;
    }

    /**
     * @param  array<string, string>  $cookies
     * @return array<string, string>
     */
    private function withoutSession(array $cookies): array
    {
        $this->assertArrayHasKey(Auth::guard('web')->getRecallerName(), $cookies);
        unset($cookies[config('session.cookie')]);

        return $cookies;
    }

    /**
     * @param  array<string, string>  $cookies
     * @return array<string, string>
     */
    private function encrypted(array $cookies): array
    {
        $this->defaultCookies = $cookies;

        return $this->prepareCookiesForRequest();
    }

    /**
     * For another process.
     *
     * @param  array<string, string>  $cookies
     * @param  array<string, string>  $data
     */
    private static function request(string $sessionStore, string $method, string $uri, array $cookies, array $data = []): Closure
    {
        $config = self::sessionStoreConfig($sessionStore);

        return static function () use ($config, $method, $uri, $cookies, $data): void {
            config($config);
            $request = Request::create($uri, $method, $data, $cookies, server: ['HTTP_ACCEPT' => 'application/json']);
            $response = TestResponse::fromBaseResponse(app(Kernel::class)->handle($request));

            if (! $response->isSuccessful()) {
                throw new LogicException("{$method} {$uri} answered {$response->getStatusCode()}: {$response->getContent()}");
            }
        };
    }
}
