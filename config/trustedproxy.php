<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Trusted proxies
    |--------------------------------------------------------------------------
    |
    | Addresses and CIDR ranges of the proxies in front of the app, comma-separated. The address and the
    | scheme that these proxies forward are the visitor's. When the list is empty, no proxy is trusted.
    | The Illuminate\Http\Middleware\TrustProxies middleware reads this value.
    |
    */

    'proxies' => array_values(array_filter(array_map(trim(...), explode(',', (string) env('TRUSTED_PROXIES', ''))))),

];
