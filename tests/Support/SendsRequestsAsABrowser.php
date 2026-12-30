<?php

namespace Tests\Support;

use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cookie;
use Illuminate\Support\Facades\File;
use Illuminate\Testing\TestResponse;

/**
 * Sends each request with nothing but its cookies: the server finds nothing in memory, only the sessions it stored.
 * To call from `setUp()` and `tearDown()`: `openSessionStore()` and `deleteSessionStore()`.
 */
trait SendsRequestsAsABrowser
{
    private string $sessionStore;

    private function openSessionStore(): void
    {
        // Kept from one request to the next, unlike the attributes of the `array` driver, which leak between them.
        $this->sessionStore = storage_path('framework/testing/sessions-'.uniqid());
        File::ensureDirectoryExists($this->sessionStore.'/sessions');
        config(self::sessionStoreConfig($this->sessionStore));
        $this->withCredentials();
    }

    private function deleteSessionStore(): void
    {
        File::deleteDirectory($this->sessionStore);
    }

    /**
     * On files, which another process can share.
     *
     * @return array<string, string>
     */
    private static function sessionStoreConfig(string $directory): array
    {
        return [
            'session.driver' => 'file',
            'session.files' => $directory.'/sessions',
            'cache.default' => 'file',
            'cache.stores.file.path' => $directory.'/cache',
        ];
    }

    /**
     * @param  array<string, string>  $cookies  The jar of the browser.
     * @param  array<string, mixed>  $data
     * @param  array<string, string>  $headers
     */
    private function sendWith(array $cookies, string $method, string $uri, array $data = [], array $headers = []): TestResponse
    {
        $this->app['session']->forgetDrivers();
        $this->app->forgetInstance('session.store');
        Auth::forgetGuards();
        Cookie::flushQueuedCookies();
        $this->defaultCookies = $cookies;

        return $this->json($method, $uri, $data, $headers);
    }

    /**
     * The jar once the browser has received the answer.
     *
     * @param  array<string, string>  $cookies
     * @return array<string, string>
     */
    private function cookiesAfter(TestResponse $response, array $cookies = []): array
    {
        foreach ($response->headers->getCookies() as $cookie) {
            if ($cookie->isCleared()) {
                unset($cookies[$cookie->getName()]);
            } elseif ($cookie->getName() !== 'XSRF-TOKEN') {
                $cookies[$cookie->getName()] = (string) $response->getCookie($cookie->getName())?->getValue();
            }
        }

        return $cookies;
    }

    /**
     * What the stored sessions still open at this address, for someone who kept every one of their cookies.
     *
     * @return list<string> The ids of these sessions.
     */
    private function sessionsThatOpen(string $uri): array
    {
        $ids = array_map(static fn (\SplFileInfo $file): string => $file->getFilename(), File::files($this->sessionStore.'/sessions'));

        return array_values(array_filter(
            $ids,
            fn (string $id): bool => $this->sendWith([config('session.cookie') => $id], 'GET', $uri)->isOk(),
        ));
    }
}
