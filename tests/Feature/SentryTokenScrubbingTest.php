<?php

namespace Tests\Feature;

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Bootstrap\BootProviders;
use Illuminate\Routing\Events\RouteMatched;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Log;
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
 * Runs the real SDK with the configuration of the app, up to the payload that it would send.
 */
class SentryTokenScrubbingTest extends TestCase
{
    private const string TOKEN = 'aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3aB3Z';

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
        ]));
        $app->make(Kernel::class)->bootstrap();

        return $app;
    }

    protected function tearDown(): void
    {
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

        foreach ($this->transport->payloads as $payload) {
            $this->assertStringNotContainsString(self::TOKEN, $payload);
            $this->assertStringNotContainsString(urlencode(self::EMAIL), $payload);
        }
    }
}
