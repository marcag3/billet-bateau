<?php

namespace Tests\Feature;

use Closure;
use Illuminate\Auth\Middleware\RedirectIfAuthenticated;
use Illuminate\Http\JsonResponse;
use Illuminate\Routing\Route;
use Illuminate\Routing\Router;
use ReflectionFunction;
use ReflectionMethod;
use ReflectionNamedType;
use Tests\TestCase;

/**
 * The app takes a success that is not JSON for the login page of a Wi-Fi, and says that the server is out of reach.
 * `OnlyReadableAnswersRule` of PHPStan then checks what each `JsonResponse` holds.
 */
class JsonAnswerTest extends TestCase
{
    public function test_every_route_that_the_app_calls_promises_json(): void
    {
        // They give a page, or send the browser to another one.
        $pages = [
            'app/confirm-email/{token}',
            'app/forgot-password',
            'app/invite/{token}',
            'app/login',
            'app/reset-password',
            'app/setup',
            'app/{any?}',
            'auth/google/callback',
            'auth/google/redirect',
            'programs/{identifier}',
            '{fallbackPlaceholder}',
        ];

        $withoutJson = array_filter($this->routes(), fn (Route $route): bool => ! $this->answersJson($route));

        $this->assertEqualsCanonicalizing($pages, array_values(array_map(fn (Route $route): string => $route->uri(), $withoutJson)));
    }

    /**
     * `guest` redirects whoever is signed in, before the controller. On a shared tablet, that is often the session of the
     * person before: whoever signs in or resets their password would land on another page without a word, and the app
     * would get HTML in place of JSON.
     */
    public function test_no_route_is_for_guests_only(): void
    {
        $router = $this->app->make(Router::class);

        foreach ($this->routes() as $route) {
            $this->assertNotContains(RedirectIfAuthenticated::class, $router->gatherRouteMiddleware($route), $route->uri());
        }
    }

    /**
     * @return list<Route> those of the app, without the ones of its packages
     */
    private function routes(): array
    {
        return array_values(array_filter(
            $this->app->make(Router::class)->getRoutes()->getRoutes(),
            static function (Route $route): bool {
                $action = $route->getAction('uses');

                return $action instanceof Closure
                    ? ! str_starts_with((string) (new ReflectionFunction($action))->getFileName(), base_path('vendor/'))
                    : str_starts_with((string) $route->getControllerClass(), 'App\\');
            },
        ));
    }

    /**
     * Only a controller can promise it: PHPStan does not know that what a closure returns is an answer.
     */
    private function answersJson(Route $route): bool
    {
        if ($route->getControllerClass() === null) {
            return false;
        }

        $method = $route->getActionMethod() === $route->getControllerClass() ? '__invoke' : $route->getActionMethod();
        $type = (new ReflectionMethod((string) $route->getControllerClass(), $method))->getReturnType();

        return $type instanceof ReflectionNamedType && ! $type->allowsNull() && is_a($type->getName(), JsonResponse::class, true);
    }
}
