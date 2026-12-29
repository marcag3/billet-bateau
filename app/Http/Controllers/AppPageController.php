<?php

namespace App\Http\Controllers;

use App\Support\Media\MediaConfig;
use Illuminate\Http\Response;

/**
 * The page of the staff app, the same at every address. Its headers are for the service worker, which stores it to open
 * the app without network: see `resources/js/service-worker/app-shell.ts`.
 */
class AppPageController extends Controller
{
    /**
     * Says that a page comes from the app, and which one: something else can answer in its place, such as the login page
     * of a Wi-Fi.
     */
    public const string PAGE_HEADER = 'X-App-Page';

    public function __invoke(): Response
    {
        return response()->view('app')->withHeaders([
            self::PAGE_HEADER => 'staff',
            'X-App-Image-Origins' => implode(' ', MediaConfig::trustedImageOrigins()),
        ]);
    }
}
