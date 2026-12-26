<?php

namespace App\Http\Middleware;

use App\Support\AppLocale;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Traits\Localizable;
use Symfony\Component\HttpFoundation\Response;

/**
 * Answers in the language of the `Accept-Language` header, then puts the previous one back.
 *
 * It comes first in the `web` and `api` groups, so that the refusals of the other middleware are translated too.
 */
class SetRequestLocale
{
    use Localizable;

    /**
     * Handle an incoming request.
     *
     * @param  Closure(Request): (Response)  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $locale = AppLocale::normalize($request->getPreferredLanguage([AppLocale::Default, 'en']));

        return $this->withLocale($locale, fn (): Response => $next($request));
    }
}
