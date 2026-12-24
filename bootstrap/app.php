<?php

use App\Http\Middleware\SetRequestLocale;
use App\Models\CustomerLink;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Exceptions\ThrottleRequestsException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Sentry\Laravel\Integration;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->statefulApi();
        $middleware->redirectGuestsTo('/app/login');
        $middleware->redirectUsersTo('/app');
        $middleware->prependToPriorityList(before: ThrottleRequests::class, prepend: SetRequestLocale::class);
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

        $schedule->command('bookings:send-departure-reminders')
            ->everyFifteenMinutes()
            ->withoutOverlapping(60)
            ->onOneServer();
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        Integration::handles($exceptions);

        $exceptions->render(fn (ThrottleRequestsException $exception, Request $request): ?JsonResponse => $request->expectsJson()
            ? response()->json(['message' => __('Too many requests. Please try again later.')], 429, $exception->getHeaders())
            : null);
    })->create();
