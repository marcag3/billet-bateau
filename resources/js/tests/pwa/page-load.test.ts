import { flushPromises } from '@vue/test-utils';
import * as Sentry from '@sentry/vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }));

const GUARD_KEY = 'app:chunk-reload';
const CHUNK = 'http://127.0.0.1/build/assets/AppProfilePage-abc.js';
const page = { render: () => null };

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const location = { href: 'http://127.0.0.1/programs', reload: vi.fn(), assign: vi.fn() };
const matchCache = vi.fn(async (): Promise<Response | undefined> => undefined);
const loadProfile = vi.fn<() => Promise<typeof page>>();
let router: Router;
let pwa: typeof import('../../pwa');
let stopListening: () => void;

const chunkError = () => new TypeError(`Failed to fetch dynamically imported module: ${CHUNK}`);

const appPage = () => new Response('<html>', { headers: { 'X-App-Page': 'staff' } });
const serverAnswers = () => fetchMock.mockImplementation(async () => appPage());
const serverIsOut = () =>
    fetchMock.mockImplementation(async () => {
        throw new TypeError('Failed to fetch');
    });

async function open(address: string): Promise<void> {
    await router.push(address).catch(() => undefined);
    await flushPromises();
}

async function start(base: string): Promise<void> {
    router = createRouter({
        history: createMemoryHistory(base),
        routes: [
            { path: '/programs', component: page },
            { path: '/other', component: async () => page },
            { path: '/profile', component: loadProfile },
        ],
    });
    const addListener = vi.spyOn(window, 'addEventListener');
    pwa.registerLazyChunkReloadHandlers(router);
    const listeners = [...addListener.mock.calls];
    stopListening = () => listeners.forEach((listener) => window.removeEventListener(...listener));
    addListener.mockRestore();
    await open('/programs');
}

describe('a page whose script does not load', () => {
    beforeEach(async () => {
        vi.resetModules();
        vi.stubEnv('PROD', true);
        vi.stubGlobal('fetch', fetchMock);
        vi.stubGlobal('location', location);
        vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: {} }) } });
        vi.stubGlobal('caches', { match: matchCache });
        sessionStorage.removeItem(GUARD_KEY);
        vi.clearAllMocks();
        matchCache.mockResolvedValue(undefined);
        loadProfile.mockImplementation(async () => {
            throw chunkError();
        });

        pwa = await import('../../pwa');
        await start('/');
    });

    afterEach(() => {
        stopListening();
        vi.useRealTimers();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it.each([
        ['nothing answers', serverIsOut],
        [
            'the login page of a Wi-Fi answers',
            () => fetchMock.mockImplementation(async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } })),
        ],
    ])('stays on the current page when %s', async (_case, cut) => {
        cut();

        await open('/profile');

        expect(location.reload).not.toHaveBeenCalled();
        expect(location.assign).not.toHaveBeenCalled();
        expect(sessionStorage.getItem(GUARD_KEY)).toBeNull();
        expect(router.currentRoute.value.path).toBe('/programs');
        expect(pwa.pageLoadFailure.value?.address).toBe('/profile');
        expect(pwa.pageLoadFailure.value?.error).toMatchObject({ name: 'ServerUnreachableError' });
    });

    it.each([
        ['staff', '/app/'],
        ['a guest', '/'],
    ])('stays on the current page of %s when only the health route answers, not the page to load', async (_who, base) => {
        stopListening();
        await start(base);
        fetchMock.mockImplementation(async (url) =>
            url === `${base}profile` ? new Response('Server Error', { status: 500 }) : Response.json({ status: 'up' }),
        );

        await open('/profile');

        expect(location.assign).not.toHaveBeenCalled();
        expect(router.currentRoute.value.path).toBe('/programs');
        expect(pwa.pageLoadFailure.value?.address).toBe('/profile');
        // Not a missing network: people would look for the trouble in the wrong place.
        expect(pwa.pageLoadFailure.value?.error).toEqual(chunkError());
    });

    it.each([502, 503, 504])('does not blame the network when only the gateway answers, with a %i', async (status) => {
        fetchMock.mockImplementation(async () => new Response('down', { status }));

        await open('/profile');

        expect(location.reload).not.toHaveBeenCalled();
        expect(location.assign).not.toHaveBeenCalled();
        expect(sessionStorage.getItem(GUARD_KEY)).toBeNull();
        expect(router.currentRoute.value.path).toBe('/programs');
        expect(pwa.pageLoadFailure.value).toEqual({ address: '/profile', error: chunkError() });
    });

    it('loads the page that was asked for when the server answers: a new version replaced its script', async () => {
        serverAnswers();

        await open('/profile');

        expect(location.assign).toHaveBeenCalledExactlyOnceWith('/profile');
        expect(sessionStorage.getItem(GUARD_KEY)).toBe('1');
        expect(pwa.pageLoadFailure.value).toBeNull();
    });

    it('says so when the script is still missing after both loads', async () => {
        serverAnswers();
        sessionStorage.setItem(GUARD_KEY, '2');

        await open('/profile');

        expect(location.assign).not.toHaveBeenCalled();
        expect(pwa.pageLoadFailure.value?.address).toBe('/profile');
    });

    it('loads the page on the next try once the network is back, since the browser remembers the failed script', async () => {
        serverIsOut();
        await open('/profile');
        serverAnswers();

        await open('/profile');

        expect(location.assign).toHaveBeenCalledExactlyOnceWith('/profile');
    });

    it('loads a page that the service worker has stored since the failure, still without network', async () => {
        serverIsOut();
        await open('/profile');
        matchCache.mockResolvedValue(new Response());

        await open('/profile');

        expect(matchCache).toHaveBeenLastCalledWith(CHUNK, { ignoreVary: true });
        expect(location.assign).toHaveBeenCalledExactlyOnceWith('/profile');
    });

    it.each([
        ['an error of the server', () => new Response('Server Error', { status: 500 })],
        ['the login page of a Wi-Fi', () => new Response('<html>')],
    ])('stays on the current page when %s would show in place of the stored page', async (_case, answer) => {
        fetchMock.mockImplementation(async () => answer());
        matchCache.mockResolvedValue(new Response());

        await open('/profile');

        expect(location.assign).not.toHaveBeenCalled();
        expect(pwa.pageLoadFailure.value?.address).toBe('/profile');
    });

    it('loads the stored page when only the gateway answers', async () => {
        fetchMock.mockImplementation(async () => new Response('down', { status: 503 }));
        matchCache.mockResolvedValue(new Response());

        await open('/profile');

        expect(location.assign).toHaveBeenCalledExactlyOnceWith('/profile');
    });

    it('loads the page on the next try when its script never answered', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        loadProfile.mockImplementation(() => new Promise(() => undefined));
        void router.push('/profile');
        await flushPromises();
        vi.advanceTimersByTime(pwa.PAGE_TIMEOUT_MS);
        serverAnswers();

        await open('/profile');

        expect(location.assign).toHaveBeenCalledExactlyOnceWith('/profile');
    });

    it('forgets the failure once another page opens', async () => {
        serverIsOut();
        await open('/profile');

        await open('/other');

        expect(pwa.pageLoadFailure.value).toBeNull();
    });

    it('says that a page is missing when the network never answers, until its script arrives', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let answer: (loaded: typeof page) => void = () => undefined;
        loadProfile.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
        const navigation = router.push('/profile');
        await flushPromises();
        expect(pwa.pageLoadFailure.value).toBeNull();

        vi.advanceTimersByTime(pwa.PAGE_TIMEOUT_MS);
        expect(pwa.pageLoadFailure.value?.address).toBe('/profile');

        answer(page);
        await navigation;
        expect(router.currentRoute.value.path).toBe('/profile');
        expect(pwa.pageLoadFailure.value).toBeNull();
    });

    it('does not count the time of a page that is already loaded, such as one that asks before it changes', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let agree: () => void = () => undefined;
        router.beforeResolve(() => new Promise<void>((resolve) => (agree = resolve)));

        const navigation = router.push('/programs?day=2');
        await flushPromises();
        vi.advanceTimersByTime(pwa.PAGE_TIMEOUT_MS);

        expect(pwa.pageLoadFailure.value).toBeNull();
        agree();
        await navigation;
    });

    describe('and that nothing handles, as the second script of a page', () => {
        /** The SDK of Sentry listens like this, and reports what it hears. */
        const reportUnhandled = vi.fn();

        // Before the app, the order that hides nothing from Sentry unless the app sees to it.
        beforeEach(async () => {
            stopListening();
            window.addEventListener('unhandledrejection', reportUnhandled);
            await start('/');
        });

        afterEach(() => window.removeEventListener('unhandledrejection', reportUnhandled));

        async function rejectUnhandled(reason: unknown): Promise<void> {
            window.dispatchEvent(Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason }));
            await flushPromises();
        }

        it('is not reported without the server', async () => {
            serverIsOut();

            await rejectUnhandled(chunkError());

            expect(reportUnhandled).not.toHaveBeenCalled();
            expect(Sentry.captureException).not.toHaveBeenCalled();
        });

        it('is reported when the server answers, and the app loads again', async () => {
            serverAnswers();
            const error = chunkError();

            await rejectUnhandled(error);

            expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(error);
            expect(location.reload).toHaveBeenCalledOnce();
        });

        it('leaves the other errors to Sentry', async () => {
            serverIsOut();

            await rejectUnhandled(new Error('Broken'));

            expect(reportUnhandled).toHaveBeenCalledOnce();
        });
    });
});
