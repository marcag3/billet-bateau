<?php

namespace Tests\Feature;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class VisitorAddressTest extends TestCase
{
    protected function tearDown(): void
    {
        unset($_SERVER['TRUSTED_PROXIES']);

        parent::tearDown();
    }

    #[DataProvider('forwardedRequests')]
    public function test_visitor_address_comes_from_the_trusted_proxies_only(
        ?string $trustedProxies,
        string $connectingAddress,
        string $forwardedFor,
        string $expectedAddress,
    ): void {
        $this->bootWithTrustedProxies($trustedProxies);

        $this->withServerVariables(['REMOTE_ADDR' => $connectingAddress])
            ->getJson('/probe', ['X-Forwarded-For' => $forwardedFor])
            ->assertOk()
            ->assertJsonPath('ip', $expectedAddress);
    }

    /**
     * @return array<string, array{?string, string, string, string}>
     */
    public static function forwardedRequests(): array
    {
        return [
            'one proxy' => ['10.0.0.5', '10.0.0.5', '198.51.100.7', '198.51.100.7'],
            'one proxy, invented address first' => ['10.0.0.5', '10.0.0.5', '192.0.2.66, 198.51.100.7', '198.51.100.7'],
            'two proxies, invented address first' => ['10.0.0.5,203.0.113.0/24', '10.0.0.5', '192.0.2.66, 198.51.100.7, 203.0.113.9', '198.51.100.7'],
            'two proxies, visitor who skips the first' => ['10.0.0.5,203.0.113.0/24', '10.0.0.5', '203.0.113.9, 198.51.100.7', '198.51.100.7'],
            'spaces and a trailing comma' => [' 10.0.0.5 , 203.0.113.0/24 , ', '10.0.0.5', '198.51.100.7, 203.0.113.9', '198.51.100.7'],
            'IPv6 visitor and proxy' => ['10.0.0.5,2001:db8:c::/48', '10.0.0.5', '2001:db8:a::7, 2001:db8:c::9', '2001:db8:a::7'],
            'request that skips the proxy' => ['10.0.0.5', '198.51.100.7', '192.0.2.66', '198.51.100.7'],
            'variable missing' => [null, '10.0.0.5', '198.51.100.7', '10.0.0.5'],
            'variable empty' => ['', '10.0.0.5', '198.51.100.7', '10.0.0.5'],
            'only separators' => [' , ', '10.0.0.5', '198.51.100.7', '10.0.0.5'],
            'wildcard' => ['*', '10.0.0.5', '198.51.100.7', '10.0.0.5'],
        ];
    }

    public function test_only_the_scheme_of_generated_links_comes_from_the_proxy(): void
    {
        $this->bootWithTrustedProxies('10.0.0.5');

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.5'])
            ->getJson('http://billet.example.com/probe', [
                'X-Forwarded-Proto' => 'https',
                'X-Forwarded-Host' => 'other.example.net',
                'X-Forwarded-Port' => '8443',
                'X-Forwarded-Prefix' => '/other',
                'Forwarded' => 'host=other.example.net;for=192.0.2.66',
            ])
            ->assertOk()
            ->assertExactJson([
                'ip' => '10.0.0.5',
                'secure' => true,
                'link' => 'https://billet.example.com/app/reset-password',
            ]);
    }

    public function test_trust_does_not_carry_over_to_the_next_request(): void
    {
        $this->bootWithTrustedProxies('10.0.0.5');

        $headers = ['X-Forwarded-For' => '198.51.100.7', 'X-Forwarded-Proto' => 'https'];

        $this->withServerVariables(['REMOTE_ADDR' => '10.0.0.5'])
            ->getJson('http://billet.example.com/probe', $headers)
            ->assertJsonPath('ip', '198.51.100.7')
            ->assertJsonPath('secure', true);

        $this->withServerVariables(['REMOTE_ADDR' => '192.0.2.66'])
            ->getJson('http://billet.example.com/probe', $headers)
            ->assertJsonPath('ip', '192.0.2.66')
            ->assertJsonPath('secure', false);
    }

    private function bootWithTrustedProxies(?string $trustedProxies): void
    {
        unset($_SERVER['TRUSTED_PROXIES']);

        if ($trustedProxies !== null) {
            $_SERVER['TRUSTED_PROXIES'] = $trustedProxies;
        }

        $this->refreshApplication();

        Route::get('/probe', fn (Request $request): array => [
            'ip' => $request->ip(),
            'secure' => $request->isSecure(),
            'link' => url('/app/reset-password'),
        ]);
    }
}
