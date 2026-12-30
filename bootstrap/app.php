<?php

use App\Http\Middleware\AddContentSecurityPolicy;
use App\Http\Middleware\CleanStrings;
use App\Http\Middleware\DropEndedSignIns;
use App\Http\Middleware\SetRequestLocale;
use App\Models\CustomerLink;
use App\Support\QueryExceptionScrubber;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Session\Middleware\StartSession;
use Laravel\Sanctum\Http\Middleware\AuthenticateSession;
use Sentry\Laravel\Integration;
use Symfony\Component\HttpFoundation\Response;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // The proxies themselves are in config/trustedproxy.php.
        $middleware->trustProxies(headers: Request::HEADER_X_FORWARDED_FOR | Request::HEADER_X_FORWARDED_PROTO);
        $middleware->replace(TrimStrings::class, CleanStrings::class);
        $middleware->append(AddContentSecurityPolicy::class);
        $middleware->redirectGuestsTo('/app/login');
        $middleware->web(prepend: SetRequestLocale::class, append: DropEndedSignIns::class);
        // Before the limits and `auth`, which ask who is signed in.
        $middleware->appendToPriorityList(StartSession::class, DropEndedSignIns::class);
        // Never with `statefulApi()`, nor `web` on a route: a request that starts the session twice copies it under a new
        // id, and the earlier one outlives the sign-out.
        $middleware->api(prepend: [SetRequestLocale::class, 'web', AuthenticateSession::class]);
    })
    ->withSchedule(function (Schedule $schedule): void {
        $schedule->command('powersync:compact')
            ->dailyAt('03:00')
            ->withoutOverlapping();

        $schedule->command('powersync:diagnostics-check')
            ->everyTenMinutes()
            ->withoutOverlapping()
            ->onOneServer();

        $schedule->command('media:prune-orphan-uploads')
            ->dailyAt('03:30')
            ->withoutOverlapping()
            ->onOneServer();

        $schedule->command('model:prune', ['--model' => [CustomerLink::class]])
            ->dailyAt('03:45')
            ->withoutOverlapping()
            ->onOneServer();

        $schedule->command('powersync:prune-journal')
            ->dailyAt('03:50')
            ->withoutOverlapping()
            ->onOneServer();

        // Each one holds the address of its guest. An email that failed for a week is of no use.
        $schedule->command('queue:prune-failed', ['--hours' => 7 * 24])
            ->dailyAt('03:55')
            ->withoutOverlapping()
            ->onOneServer();

        $schedule->command('telescope:prune', ['--hours' => 7 * 24])
            ->dailyAt('04:00')
            ->withoutOverlapping()
            ->onOneServer();

        $schedule->command('bookings:send-departure-reminders')
            ->everyFifteenMinutes()
            ->withoutOverlapping(60)
            ->onOneServer();
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        Integration::handles($exceptions);
        $exceptions->map(QueryException::class, QueryExceptionScrubber::scrub(...));

        $exceptions->respond(function (Response $response): Response {
            $message = $response instanceof JsonResponse ? match ($response->getStatusCode()) {
                401 => __('Unauthenticated.'),
                403 => __('This action is unauthorized.'),
                404 => __('This item was not found on the server. It may have been deleted.'),
                419 => __('CSRF token mismatch.'),
                429 => __('Too many requests. Please try again later.'),
                500 => config('app.debug') ? null : __('Server Error'),
                default => null,
            } : null;

            return $message === null
                ? $response
                : $response->setData([...$response->getData(true), 'message' => $message]);
        });
    })->create();
