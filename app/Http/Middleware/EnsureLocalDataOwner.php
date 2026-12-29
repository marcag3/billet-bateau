<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * The app says whose local data it exchanges. On a shared device, someone else may have signed in since, perhaps in
 * another tab: their session would take the changes of the person before for its own, and its token would fill the
 * local data of that person with other programs. The whole request is refused, and the changes stay on the device.
 *
 * An app from before this header does not send it, and goes on as it did.
 */
class EnsureLocalDataOwner
{
    public const string HEADER = 'X-Local-Data-Owner';

    /**
     * @param  Closure(Request): Response  $next
     */
    public function handle(Request $request, Closure $next): Response
    {
        $owner = $request->header(self::HEADER);

        if ($owner !== null && $owner !== (string) $request->user()?->getAuthIdentifier()) {
            abort(Response::HTTP_CONFLICT, 'This session does not belong to the owner of the local data.');
        }

        return $next($request);
    }
}
