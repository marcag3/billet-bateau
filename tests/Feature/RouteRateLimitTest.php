<?php

namespace Tests\Feature;

use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Routing\Router;
use Illuminate\Support\Str;
use Tests\TestCase;

class RouteRateLimitTest extends TestCase
{
    /**
     * Without a prefix, every limit of a visitor shares one counter: the calls to one route use up the limit of another.
     */
    public function test_each_limit_written_on_a_route_counts_on_its_own(): void
    {
        $limitsByPrefix = [];
        $withoutPrefix = [];

        foreach ($this->numericLimits() as [$route, $limit, $prefix]) {
            if ($prefix === '') {
                $withoutPrefix[] = "{$route} (throttle:{$limit})";
            } else {
                $limitsByPrefix[$prefix][$limit] = $route;
            }
        }

        $this->assertSame([], $withoutPrefix, 'Name the counter of these limits: throttle:60,1,<name>.');
        $this->assertNotEmpty($limitsByPrefix);
        $this->assertSame(
            [],
            array_filter($limitsByPrefix, static fn (array $limits): bool => count($limits) > 1),
            'These counters have several limits: give each limit its own name.',
        );
    }

    /**
     * @return list<array{string, string, string}> the route, « maximum,minutes », and the prefix of the counter
     */
    private function numericLimits(): array
    {
        $router = $this->app->make(Router::class);
        $limits = [];

        foreach ($router->getRoutes()->getRoutes() as $route) {
            foreach ($router->gatherRouteMiddleware($route) as $middleware) {
                if (! is_string($middleware) || ! is_a(Str::before($middleware, ':'), ThrottleRequests::class, true)) {
                    continue;
                }

                $parameters = explode(',', Str::after($middleware, ':'));
                if (is_numeric($parameters[0])) {
                    $limits[] = [
                        implode('|', $route->methods()).' '.$route->uri(),
                        $parameters[0].','.($parameters[1] ?? '1'),
                        $parameters[2] ?? '',
                    ];
                }
            }
        }

        return $limits;
    }
}
