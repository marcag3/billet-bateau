<?php

namespace App\Http\Middleware;

use App\Support\ContentSecurityPolicy;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Vite;
use Symfony\Component\HttpFoundation\Response;

/**
 * The other security headers, which do not depend on the configuration, are in
 * deploy/config/caddy/server-extra-directives: Caddy also adds them to the files that it serves without PHP.
 */
class AddContentSecurityPolicy
{
    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        if (! $this->isExempt($request)) {
            $response->headers->set(ContentSecurityPolicy::headerName(), ContentSecurityPolicy::build());
        }

        return $response;
    }

    /**
     * Telescope runs inline scripts, and the Vite server is on another origin.
     */
    private function isExempt(Request $request): bool
    {
        $telescope = (string) config('telescope.path');

        return $request->is($telescope, $telescope.'/*') || Vite::isRunningHot();
    }
}
