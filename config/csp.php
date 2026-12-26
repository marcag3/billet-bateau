<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Enforcement
    |--------------------------------------------------------------------------
    |
    | False: browsers only list, in their console, what the policy of
    | App\Support\ContentSecurityPolicy would block. True: they block it.
    | A device opens the app offline with the policy of its last visit online.
    |
    */

    'enforce' => (bool) env('CSP_ENFORCE', false),

    /*
    |--------------------------------------------------------------------------
    | Sentry of the browser
    |--------------------------------------------------------------------------
    |
    | The DSN that the frontend was built with, so that it may send its errors.
    | The production image sets it.
    |
    */

    'browser_sentry_dsn' => env('VITE_SENTRY_DSN'),

];
