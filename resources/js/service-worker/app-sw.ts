// @ts-nocheck — build-time `self` is a service worker; project `lib` is DOM, not webworker
import { clientsClaim } from 'workbox-core';
import { addPlugins, cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { WORKER_ASSETS_SCOPE } from '../pwa/constants';
import { buildFilesOnly, fetchShell, IMAGE_ORIGINS_HEADER, respondWithShell, SHELL_URL } from './app-shell';
import { respondWithPhoto } from './photos';

declare const __APP_BUILD_ID__: string;

const SHELL_CACHE = `shell-${__APP_BUILD_ID__}`;
/** Without the build: the photos stay after an update. */
const PHOTO_CACHE = 'photos';

/**
 * Only the installation stores the page, along with the scripts that it needs. The page of a later version needs others:
 * it comes with the installation of that version.
 */
async function storeShell() {
    const shell = await fetchShell();

    await (await caches.open(SHELL_CACHE)).put(SHELL_URL, shell);
}

async function matchStoredShell() {
    return (await caches.open(SHELL_CACHE)).match(SHELL_URL);
}

async function deleteStaleCaches() {
    const names = await caches.keys();

    await Promise.all(
        names
            .filter((name) => !name.startsWith('workbox-') && name !== SHELL_CACHE && name !== PHOTO_CACHE)
            .map((name) => caches.delete(name)),
    );
}

/**
 * @param {FetchEvent} event
 */
async function respondWithImage(event) {
    const { request } = event;
    const origins = (await matchStoredShell())?.headers.get(IMAGE_ORIGINS_HEADER)?.split(' ') ?? [];

    if (!origins.includes(new URL(request.url).origin)) {
        return fetch(request);
    }

    return respondWithPhoto(request, await caches.open(PHOTO_CACHE), (storing) => event.waitUntil(storing));
}

/**
 * Second registration of this script, for the web workers of the app: see `WORKER_ASSETS_SCOPE`. It stores
 * nothing, and reads what the first one has precached. Asset names carry a hash, so a stored one is never stale.
 */
function serveWorkerAssets() {
    self.addEventListener('fetch', (event) => {
        const { request } = event;

        if (request.method !== 'GET' || !new URL(request.url).pathname.startsWith('/build/assets/')) {
            return;
        }

        event.respondWith(
            caches.match(request, { ignoreVary: true }).then((stored) => stored ?? fetch(request)),
        );
    });
}

function serveApp() {
    // Static assets: Workbox precache handles /build/** at install time.
    cleanupOutdatedCaches();
    addPlugins([buildFilesOnly]);
    precacheAndRoute(self.__WB_MANIFEST || []);

    self.addEventListener('install', (event) => {
        event.waitUntil(storeShell());
    });

    self.addEventListener('activate', (event) => {
        event.waitUntil(deleteStaleCaches());
    });

    self.addEventListener('fetch', (event) => {
        const { request } = event;

        if (request.method !== 'GET') {
            return;
        }

        const url = new URL(request.url);

        if (url.origin !== self.location.origin) {
            if (request.destination !== 'image') {
                return;
            }

            event.respondWith(respondWithImage(event));

            return;
        }

        if (request.mode === 'navigate' && url.pathname.startsWith('/app')) {
            event.respondWith(respondWithShell(() => fetch(request, { cache: 'no-store' }), matchStoredShell));
        }
    });
}

self.skipWaiting();
clientsClaim();

if (new URL(self.registration.scope).pathname === WORKER_ASSETS_SCOPE) {
    serveWorkerAssets();
} else {
    serveApp();
}
