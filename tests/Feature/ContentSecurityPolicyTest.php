<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Vite;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

class ContentSecurityPolicyTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Vite::useHotFile(storage_path('framework/testing/no-vite-server'));
    }

    #[DataProvider('pages')]
    public function test_the_policy_is_only_reported_by_default(string $path): void
    {
        User::factory()->create();

        $response = $this->get($path);

        $this->assertStringContainsString("script-src 'self'", (string) $response->headers->get('Content-Security-Policy-Report-Only'));
        $response->assertHeaderMissing('Content-Security-Policy');
    }

    /**
     * @return array<string, array{string}>
     */
    public static function pages(): array
    {
        return [
            'public site' => ['/'],
            'staff app' => ['/app/login'],
            'redirect to the sign-in page' => ['/app/programs'],
            'API answer' => ['/api/public/programs'],
            'unknown API address' => ['/api/unknown'],
        ];
    }

    public function test_the_policy_is_enforced_once_it_is_switched_on(): void
    {
        config(['csp.enforce' => true]);

        $response = $this->get('/');

        $this->assertStringContainsString("script-src 'self'", (string) $response->headers->get('Content-Security-Policy'));
        $response->assertHeaderMissing('Content-Security-Policy-Report-Only');
    }

    public function test_the_policy_allows_the_configured_servers_and_nothing_else(): void
    {
        config([
            'media.public_base_url' => 'https://media.example.com/app',
            'media.trusted_origins' => 'https://old-media.example.com',
            'filesystems.s3_presign_endpoint' => 'https://account.r2.cloudflarestorage.com',
            'powersync.public_url' => 'https://sync.example.com/base',
            'csp.browser_sentry_dsn' => 'https://key@o1.ingest.sentry.io/42',
        ]);

        $directives = $this->directives($this->get('/'));

        $this->assertSame([
            'default-src' => "'self'",
            'script-src' => "'self' 'wasm-unsafe-eval'",
            'style-src' => "'self' 'unsafe-inline'",
            'img-src' => "'self' data: blob: https://*.tile.openstreetmap.org https://media.example.com https://old-media.example.com",
            'connect-src' => "'self' https://sync.example.com wss://sync.example.com https://account.r2.cloudflarestorage.com https://o1.ingest.sentry.io",
            'object-src' => "'none'",
            'base-uri' => "'self'",
            'form-action' => "'self'",
            'frame-ancestors' => "'self'",
        ], $directives);
    }

    public function test_the_policy_allows_local_servers_over_http(): void
    {
        config([
            'filesystems.s3_presign_endpoint' => 'http://localhost:9000',
            'powersync.public_url' => 'http://localhost:6080',
            'csp.browser_sentry_dsn' => null,
        ]);

        $directives = $this->directives($this->get('/'));

        $this->assertSame("'self' http://localhost:6080 ws://localhost:6080 http://localhost:9000", $directives['connect-src']);
    }

    public function test_the_vite_server_and_telescope_get_no_policy(): void
    {
        $this->get('/'.config('telescope.path'))->assertHeaderMissing('Content-Security-Policy-Report-Only');

        $hotFile = tempnam(sys_get_temp_dir(), 'hot');
        file_put_contents($hotFile, 'http://localhost:5173');
        Vite::useHotFile($hotFile);

        $this->get('/')->assertHeaderMissing('Content-Security-Policy-Report-Only');

        unlink($hotFile);
    }

    /**
     * @param  TestResponse<Response>  $response
     * @return array<string, string>
     */
    private function directives(TestResponse $response): array
    {
        $directives = [];
        foreach (explode('; ', (string) $response->headers->get('Content-Security-Policy-Report-Only')) as $directive) {
            [$name, $sources] = explode(' ', $directive, 2) + [1 => ''];
            $directives[$name] = $sources;
        }

        return $directives;
    }
}
