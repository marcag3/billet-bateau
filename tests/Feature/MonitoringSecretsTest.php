<?php

namespace Tests\Feature;

use App\Enums\BookingCancelledBy;
use App\Models\Booking;
use App\Models\Trip;
use App\Models\User;
use App\Notifications\BookingCancellationNotification;
use App\Support\BookingMail;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\Connection;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Bootstrap\BootProviders;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Events\RouteMatched;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Laravel\Telescope\Contracts\EntriesRepository;
use Laravel\Telescope\EntryType;
use Laravel\Telescope\EntryUpdate;
use Laravel\Telescope\IncomingEntry;
use Laravel\Telescope\Telescope;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Sentry\Event as SentryEvent;
use Sentry\Options;
use Sentry\SentrySdk;
use Sentry\Serializer\PayloadSerializer;
use Sentry\Transport\Result;
use Sentry\Transport\ResultStatus;
use Sentry\Transport\TransportInterface;
use Tests\TestCase;

/**
 * Runs the real Sentry SDK and the real Telescope with the configuration of the app, up to the payload that
 * the one would send and to the entries that the other stores.
 */
class MonitoringSecretsTest extends TestCase
{
    use RefreshDatabase;

    private const string TOKEN = 'aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3Z';

    private const string PASSWORD = 'the current one, 1234';

    private const string NEW_PASSWORD = 'the new one, 5678';

    private const string EMAIL = 'guest@example.com';

    private TransportInterface $transport;

    public function createApplication(): Application
    {
        $this->transport = new class implements TransportInterface
        {
            /** @var array<string, string> */
            public array $payloads = [];

            public function send(SentryEvent $event): Result
            {
                $this->payloads[(string) $event->getType()] = (new PayloadSerializer(new Options))->serialize($event);

                return new Result(ResultStatus::success(), $event);
            }

            public function close(?int $timeout = null): Result
            {
                return new Result(ResultStatus::success());
            }
        };

        $app = require Application::inferBasePath().'/bootstrap/app.php';
        $this->traitsUsedByTest = class_uses_recursive(static::class);
        $app->beforeBootstrapping(BootProviders::class, fn (Application $app) => $app['config']->set([
            'sentry.dsn' => 'https://public@sentry.invalid/1',
            'sentry.transport' => $this->transport,
            'sentry.traces_sample_rate' => 1.0,
            'telescope.enabled' => true,
        ]));
        $app->make(Kernel::class)->bootstrap();

        return $app;
    }

    protected function setUp(): void
    {
        parent::setUp();

        // It only starts by itself for a request to a server.
        Telescope::startRecording();
    }

    protected function tearDown(): void
    {
        Telescope::stopRecording();
        Telescope::flushEntries();

        parent::tearDown();

        SentrySdk::init();
    }

    /**
     * @return array<string, array{string, string, string}>
     */
    public static function addressesWithAToken(): array
    {
        $token = self::TOKEN;
        $email = urlencode(self::EMAIL);

        return [
            'invitation page' => ['GET', "/app/invite/{$token}", '/app/invite/[Filtered]'],
            'invitation' => ['GET', "/invite/{$token}", '/invite/[Filtered]'],
            'accepted invitation' => ['POST', "/invite/{$token}/accept", '/invite/[Filtered]/accept'],
            'change of email page' => ['GET', "/app/confirm-email/{$token}", '/app/confirm-email/[Filtered]'],
            'cancellation page' => ['GET', "/bookings/cancel/{$token}", '/bookings/cancel/[Filtered]'],
            'cancellation' => ['POST', "/api/public/bookings/cancel/{$token}", '/api/public/bookings/cancel/[Filtered]'],
            'attendance page' => ['GET', "/bookings/confirm/{$token}", '/bookings/confirm/[Filtered]'],
            'attendance' => ['POST', "/api/public/bookings/confirm/{$token}", '/api/public/bookings/confirm/[Filtered]'],
            'password reset page' => [
                'GET',
                "/app/reset-password?token={$token}&email={$email}",
                '/app/reset-password?token=[Filtered]&email=[Filtered]',
            ],
        ];
    }

    #[DataProvider('addressesWithAToken')]
    public function test_reports_an_error_of_a_page_without_its_token(string $method, string $address, string $masked): void
    {
        Event::listen(RouteMatched::class, function (): void {
            $url = request()->fullUrl();

            Log::info("Opened {$url}", ['url' => $url, 'link' => str($url), 'nested' => ['token' => self::TOKEN]]);
            DB::select('select 1 as "'.self::TOKEN.'"');

            throw new RuntimeException("Failed on {$url}");
        });

        $this->withHeader('Referer', url($address))
            ->json($method, $address, $method === 'POST' ? ['token' => self::TOKEN] : [])
            ->assertStatus(500);

        $this->assertSame(['event', 'transaction'], array_keys($this->transport->payloads));

        $event = json_decode(explode("\n", $this->transport->payloads['event'])[2], true);
        $this->assertSame(url('/').$masked, $event['request']['url']);

        $this->assertStringContainsString('[Filtered]', $this->telescopeEntry(EntryType::REQUEST)['uri']);
        $this->assertMonitoringHoldsNone([self::TOKEN, urlencode(self::EMAIL)]);
    }

    /**
     * @return array<string, array{string, string, array<string, string>}>
     */
    public static function formsWithAPassword(): array
    {
        $new = ['password' => self::NEW_PASSWORD, 'password_confirmation' => self::NEW_PASSWORD];

        return [
            'login' => ['POST', '/login', ['email' => self::EMAIL, 'password' => self::PASSWORD]],
            'password reset' => ['POST', '/reset-password', ['email' => self::EMAIL, 'token' => 'short-token', ...$new]],
            'password change' => ['PUT', '/api/auth/password', ['current_password' => self::PASSWORD, ...$new]],
            'email change' => [
                'PUT',
                '/api/auth/profile',
                ['name' => 'Guest', 'email' => 'new@example.com', 'current_password' => self::PASSWORD],
            ],
        ];
    }

    /**
     * @param  array<string, string>  $form
     */
    #[DataProvider('formsWithAPassword')]
    public function test_records_a_server_error_of_a_form_without_its_passwords(string $method, string $address, array $form): void
    {
        $user = User::factory()->create(['email' => self::EMAIL, 'password' => self::PASSWORD]);
        if ($method === 'PUT') {
            $this->actingAs($user);
        }
        $this->breakQueriesOn('users');

        $this->json($method, $address, $form)->assertStatus(500);

        $masked = array_map(fn (): string => '[Filtered]', array_diff_key($form, ['email' => true, 'name' => true]));
        $event = json_decode(explode("\n", $this->transport->payloads['event'])[2], true);
        $this->assertEquals([...$form, ...$masked], $event['request']['data']);
        $this->assertEquals([...$form, ...$masked], $this->telescopeEntry(EntryType::REQUEST)['payload']);
        $this->assertStringContainsString('"users"', $this->telescopeEntry(EntryType::EXCEPTION)['message']);
        $this->assertMonitoringHoldsNone([self::PASSWORD, self::NEW_PASSWORD, 'short-token', '$2y$']);
    }

    public function test_records_a_server_error_without_nested_secrets_and_session_cookies(): void
    {
        $secret = Str::random(20);
        $this->breakQueriesOn('users');

        $this->withHeader('Authorization', "Bearer {$secret}")->postJson('/login', [
            'email' => self::EMAIL,
            'password' => $secret,
            'batch' => [['id' => 'kept', 'data' => ['password' => $secret, 'guest_token' => $secret]]],
        ])->assertStatus(500);

        $request = $this->telescopeEntry(EntryType::REQUEST);
        $this->assertSame(
            [['id' => 'kept', 'data' => ['password' => '[Filtered]', 'guest_token' => '[Filtered]']]],
            $request['payload']['batch'],
        );
        $this->assertSame('[Filtered]', $request['response_headers']['set-cookie']);
        $this->assertMonitoringHoldsNone([$secret]);
    }

    public function test_records_a_failed_upload_without_what_its_changes_hold(): void
    {
        // Sentry also sends the lines of code around each call.
        $name = Str::random(20);
        $this->breakQueriesOn('programs');
        $change = ['op_id' => 1, 'tx_id' => 2, 'op' => 'PUT', 'type' => 'bookings', 'id' => (string) Str::ulid()];

        $this->actingAs(User::factory()->create())->postJson('/api/powersync/upload', ['client_id' => 'device', 'crud' => [
            [...$change, 'data' => ['contact_name' => $name], 'metadata' => $name],
            $name,
        ]])->assertStatus(500);

        $this->assertSame(
            ['client_id' => 'device', 'crud' => [$change, '[Filtered]']],
            $this->telescopeEntry(EntryType::REQUEST)['payload'],
        );
        $this->assertMonitoringHoldsNone([$name]);
    }

    public function test_records_a_server_error_of_the_google_sign_in_without_its_code(): void
    {
        $code = Str::random(20);
        $state = Str::random(20);
        Event::listen(RouteMatched::class, fn () => throw new RuntimeException('Failed on '.request()->fullUrl()));

        $this->get("/auth/google/callback?state={$state}&code=4/0Ab_{$code}&scope=email")->assertStatus(500);

        $this->assertSame('email', $this->telescopeEntry(EntryType::REQUEST)['payload']['scope']);
        $this->assertMonitoringHoldsNone([$code, $state]);
    }

    public function test_records_the_failure_of_a_job_without_the_token_in_its_message(): void
    {
        $job = IncomingEntry::make(['status' => 'failed']);
        Telescope::recordJob($job);
        Telescope::recordUpdate(EntryUpdate::make($job->uuid, EntryType::JOB, [
            'exception' => ['message' => 'Failed on /invite/'.self::TOKEN],
        ]));

        Telescope::store($this->app->make(EntriesRepository::class));

        $this->assertSame('Failed on /invite/[Filtered]', $this->telescopeEntry(EntryType::JOB)['exception']['message']);
    }

    /**
     * The job carries what the email says, for when its booking is deleted before it leaves.
     */
    public function test_records_a_cancellation_email_that_fails_without_what_it_says(): void
    {
        $name = Str::random(20);
        $this->failToSendACancellation($this->cancelledBooking($name));

        $this->assertMonitoringHoldsNone([$name]);
    }

    /**
     * Telescope keeps the whole job of a tag that someone monitors.
     */
    public function test_a_monitored_job_of_a_cancellation_is_recorded_without_its_letter(): void
    {
        $booking = $this->cancelledBooking('Marie');
        $entries = $this->app->make(EntriesRepository::class);
        $entries->monitor([Booking::class.':'.$booking->getKey()]);
        $entries->loadMonitoredTags();

        $this->failToSendACancellation($booking);

        $job = DB::table('telescope_entries')->where('type', EntryType::JOB)->sole()->content;
        $this->assertStringContainsString('BookingCancellationNotification', $job);
        $this->assertStringNotContainsString('introLines', $job);
    }

    private function cancelledBooking(string $name): Booking
    {
        return Booking::factory()->forTrip(Trip::factory()->create(['scheduled_departure_at' => now()->addWeek()]))->create([
            'contact_name' => $name, 'contact_email' => self::EMAIL, 'deleted_at' => now(), 'cancelled_by' => BookingCancelledBy::Staff,
        ]);
    }

    private function failToSendACancellation(Booking $booking): void
    {
        Mail::extend('down', static fn () => throw new RuntimeException('The mail server is down.'));
        config(['mail.mailers.down' => ['transport' => 'down'], 'mail.default' => 'down']);

        try {
            BookingMail::send($booking, new BookingCancellationNotification($booking));
            $this->fail('The email left.');
        } catch (RuntimeException $exception) {
            report($exception);
        }
        Telescope::store($this->app->make(EntriesRepository::class));
    }

    /**
     * Fails like a lost database: the message of the exception holds the query with its values.
     */
    private function breakQueriesOn(string $table): void
    {
        DB::beforeExecuting(function (string $query, array $bindings, Connection $connection) use ($table): void {
            if (str_contains($query, "\"{$table}\"")) {
                throw new QueryException($connection->getName(), $query, $bindings, new RuntimeException('Connection lost'));
            }
        });
    }

    /**
     * @return array<string, mixed>
     */
    private function telescopeEntry(string $type): array
    {
        return json_decode(DB::table('telescope_entries')->where('type', $type)->sole()->content, true);
    }

    /**
     * @param  list<string>  $secrets
     */
    private function assertMonitoringHoldsNone(array $secrets): void
    {
        $entries = DB::table('telescope_entries')->pluck('content')->all();
        $this->assertNotEmpty($entries);

        foreach ([...$entries, ...array_values($this->transport->payloads)] as $recorded) {
            foreach ($secrets as $secret) {
                $this->assertStringNotContainsString($secret, stripslashes($recorded));
            }
        }
    }
}
