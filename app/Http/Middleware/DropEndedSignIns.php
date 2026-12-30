<?php

namespace App\Http\Middleware;

use App\Support\Auth\SignIns;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Right after the start of the session, before anything asks who is signed in: `bootstrap/app.php` sets the order.
 */
class DropEndedSignIns
{
    /**
     * @param  Closure(Request): Response  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        SignIns::dropEnded($request);

        return $next($request);
    }
}
