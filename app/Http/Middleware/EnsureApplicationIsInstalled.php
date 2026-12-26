<?php

namespace App\Http\Middleware;

use App\Support\Auth\Installation;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureApplicationIsInstalled
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        if (Installation::isDone()) {
            return $next($request);
        }

        if ($request->expectsJson() || $request->is('login')) {
            return response()->json([
                'message' => __('Setup is required before signing in.'),
            ], 423);
        }

        return redirect()->route('app.setup');
    }
}
