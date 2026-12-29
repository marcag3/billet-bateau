import type { SyncStatus } from '@powersync/common';
import { mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import AppSyncToolbarMenu from '../../components/AppSyncToolbarMenu.vue';
import AppSyncPendingNotice from '../../components/molecules/AppSyncPendingNotice.vue';
import { useServerOutOfReach } from '../../composables/useServerOutOfReach';
import { hasBootstrappedCollection, outboxPendingCount } from '../../powersync/powersync-runtime-state';
import { watchServerAnswer } from '../../powersync/server-answer';
import { AppServerSyncError } from '../../powersync/sync-error';
import { recordSyncStatus, resetSyncFacts, trackBrowserOnline } from '../../powersync/sync-health-state';
import { quasarOptions } from '../../quasar.options';
import { useAuthStore } from '../../store/auth.store';
import { i18n } from '../../utilities/i18n';
import { settleDialogs } from '../mocks/dialogs';

/** What the browser says of a server that is down behind its proxy, and of a network that is missing. */
const CUT = new TypeError('Failed to fetch');
const NOT_ARRIVING = 'A technical problem keeps the server data from arriving.';

let wrapper: VueWrapper;
let isOnline: boolean;
let server: 'answers' | 'fails' | 'refuses' | 'hangs' | 'wifi';
let status: Partial<SyncStatus>;
let watching: AbortController;
const requestUpload = vi.fn();

async function report(next: Partial<SyncStatus>): Promise<void> {
    status = { ...status, ...next };
    recordSyncStatus({
        connected: false,
        connecting: false,
        uploading: false,
        downloading: false,
        statusForPriority: () => ({ hasSynced: status.hasSynced }),
        ...status,
    } as SyncStatus);
    await settleDialogs();
}

/** PowerSync tries again every 5 seconds, and keeps the last error until a sync succeeds. */
async function failFor(seconds: number): Promise<void> {
    for (let elapsed = 0; elapsed < seconds; elapsed += 5) {
        await report({ connecting: true });
        await report({ connecting: false, downloadError: CUT });
        await vi.advanceTimersByTimeAsync(5_000);
    }
    await settleDialogs();
}

async function setOnline(next: boolean): Promise<void> {
    isOnline = next;
    window.dispatchEvent(new Event(next ? 'online' : 'offline'));
    await settleDialogs();
}

const header = () => wrapper.get('button').attributes('aria-label');
const notice = () => wrapper.get('.notice').text();
const redMark = () => wrapper.find('.q-badge.bg-negative').exists();

async function openMenu(): Promise<string> {
    await wrapper.get('button').trigger('click');
    await settleDialogs();

    return document.querySelector('.sync-panel')?.textContent?.split('Technical details')[0] ?? '';
}

beforeEach(() => {
    vi.useFakeTimers();
    isOnline = true;
    server = 'answers';
    requestUpload.mockClear();
    status = {};
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => isOnline);
    vi.stubGlobal('fetch', vi.fn(() => {
        if (server === 'refuses' || !isOnline) {
            return Promise.reject(CUT);
        }
        if (server === 'hangs') {
            return new Promise(() => undefined);
        }

        if (server === 'wifi') {
            return Promise.resolve(new Response('<html>Sign in to the Wi-Fi</html>'));
        }

        return Promise.resolve(Response.json({}, { status: server === 'fails' ? 503 : 200 }));
    }));
    useAuthStore().$patch({ user: { id: 'user' } as never, isAuthenticated: true });
    trackBrowserOnline();
    hasBootstrappedCollection.value = true;
    watching = new AbortController();
    watchServerAnswer(requestUpload, vi.fn(), watching.signal);
    const Page = defineComponent({
        setup() {
            const isServerOutOfReach = useServerOutOfReach();

            return () => [
                h(AppSyncToolbarMenu),
                h('div', { class: 'notice' }, [
                    h(AppSyncPendingNotice, {
                        isMissing: true,
                        loadingTitle: 'Loading',
                        loadingHint: '',
                        missingTitle: 'Missing',
                        networkHint: 'NETWORK',
                        blockedHint: 'BLOCKED',
                    }),
                ]),
                isServerOutOfReach.value ? h('p', { class: 'needs-server' }) : null,
            ];
        },
    });
    wrapper = mount(Page, {
        attachTo: document.body,
        global: { plugins: [[Quasar, quasarOptions], i18n], stubs: { AppUploadNoticesDialog: true } },
    });
});

afterEach(() => {
    watching.abort();
    wrapper.unmount();
    hasBootstrappedCollection.value = false;
    outboxPendingCount.value = 0;
    resetSyncFacts();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe.each([
    { device: 'a device that never synced', hasSynced: false, blocked: 'Sync blocked' },
    { device: 'a device with data', hasSynced: true, blocked: 'Saved data only' },
])('on $device', ({ hasSynced, blocked }) => {
    beforeEach(() => report({ hasSynced }));

    it.each(['answers', 'fails'] as const)('blames the server when only the sync service is cut (the app server %s)', async (state) => {
        server = state;
        await failFor(10);
        expect(notice()).toContain('Loading');
        expect(redMark()).toBe(false);

        await failFor(10);
        expect(notice()).toContain('BLOCKED');
        expect(header()).toContain(blocked);
        expect(redMark()).toBe(true);
        expect(await openMenu()).toContain(NOT_ARRIVING);
        expect(wrapper.find('.needs-server').exists()).toBe(false);
    });

    it.each(['refuses', 'wifi'] as const)('says calmly that the network is missing when the app server does not answer either (%s)', async (state) => {
        server = state;
        await failFor(5);
        expect(notice()).toContain('NETWORK');
        expect(header()).toBe('Sync status. Offline');
        expect(wrapper.find('.needs-server').exists()).toBe(true);

        await failFor(60);
        expect(notice()).toContain('NETWORK');
        expect(header()).toBe('Sync status. Offline');
        expect(redMark()).toBe(false);
        expect(await openMenu()).not.toContain(NOT_ARRIVING);
    });

    it('says it too when nothing ever answers', async () => {
        server = 'hangs';
        await report({ connecting: true });
        await vi.advanceTimersByTimeAsync(16_000);
        await settleDialogs();

        expect(notice()).toContain('NETWORK');
        expect(header()).toBe('Sync status. Offline');
    });

    it('corrects the reason at the next attempt, in both directions', async () => {
        server = 'refuses';
        await failFor(60);

        // Not at once: the sync service may only be starting again.
        server = 'answers';
        await failFor(10);
        expect(notice()).toContain('Loading');
        expect(redMark()).toBe(false);
        await failFor(15);
        expect(notice()).toContain('BLOCKED');

        server = 'refuses';
        await failFor(10);
        expect(notice()).toContain('NETWORK');
        expect(header()).toBe('Sync status. Offline');
        expect(redMark()).toBe(false);
    });

    it('does not ask the server while the browser knows that it is offline', async () => {
        await setOnline(false);
        vi.mocked(fetch).mockClear();
        await failFor(30);

        expect(fetch).not.toHaveBeenCalled();
        expect(notice()).toContain('NETWORK');
        expect(header()).toBe('Sync status. Offline');
    });
});

it('keeps one reason between two attempts', async () => {
    await report({ hasSynced: false });
    await failFor(20);

    const seen = new Set<string>();
    for (let step = 0; step < 100; step += 1) {
        if (step % 25 === 0) {
            await report({ connecting: true });
        }
        if (step % 25 === 5) {
            await report({ connecting: false });
        }
        await vi.advanceTimersByTimeAsync(200);
        seen.add(`${header()} ${notice()}`);
    }

    expect([...seen]).toHaveLength(1);
});

it('asks nothing once the data arrive, even with the error of an earlier upload', async () => {
    await report({ hasSynced: true });
    await report({ downloadError: CUT, uploadError: CUT });
    await report({ connected: true, downloadError: undefined });
    await vi.advanceTimersByTimeAsync(5_000);
    vi.mocked(fetch).mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    await settleDialogs();

    expect(fetch).not.toHaveBeenCalled();
    expect(header()).toBe('Sync status. Live sync');
    expect(wrapper.find('.needs-server').exists()).toBe(false);
});

it('does not tell that changes wait for the network when only the sync service is cut', async () => {
    outboxPendingCount.value = 1;
    await report({ hasSynced: true });
    await failFor(6 * 60);

    const menu = await openMenu();
    expect(menu).toContain('Changes are waiting to be sent');
    expect(menu).not.toMatch(/when the network is back|not leaving this device/);
});

describe('when something answers our own requests in place of the app server', () => {
    const intercepted = new AppServerSyncError('gateway', 'Failed to fetch /api');

    async function receiveFor(seconds: number, errors: Partial<SyncStatus>): Promise<void> {
        for (let elapsed = 0; elapsed < seconds; elapsed += 5) {
            await report({ connecting: true });
            await report({ connecting: false, ...errors });
            await vi.advanceTimersByTimeAsync(5_000);
        }
        await settleDialogs();
    }

    beforeEach(() => report({ hasSynced: true }));

    it.each([
        ['and nothing waits', 0, { downloadError: intercepted }],
        ['in place of the sync service too', 0, { downloadError: new Error('Unexpected token < in JSON') }],
        ['and changes wait', 1, { downloadError: CUT, uploadError: intercepted }],
    ])('the page of a Wi-Fi is a missing network, not a failure, %s', async (_case, waiting, errors) => {
        outboxPendingCount.value = waiting;
        server = 'wifi';
        await receiveFor(60, errors);

        expect(header()).toMatch(/^Sync status\. Offline/);
        expect(redMark()).toBe(false);
        expect(await openMenu()).not.toContain(NOT_ARRIVING);
        expect(requestUpload).not.toHaveBeenCalled();

        // Not at once: PowerSync has not tried again yet.
        server = 'answers';
        await receiveFor(10, errors);
        expect(redMark()).toBe(false);
    });

    it('its proxy is a failure once it lasts', async () => {
        server = 'fails';
        await receiveFor(30, { downloadError: intercepted });

        expect(header()).toContain('Saved data only');
        expect(await openMenu()).toContain(NOT_ARRIVING);
    });
});

describe('changes that wait while the sync service is down', () => {
    beforeEach(() => report({ hasSynced: true }));

    it('leave as soon as the app server answers', async () => {
        outboxPendingCount.value = 1;
        server = 'refuses';
        await failFor(30);
        expect(requestUpload).not.toHaveBeenCalled();

        server = 'answers';
        await failFor(5);
        expect(requestUpload).toHaveBeenCalled();
    });

    it('are tried again while the server fails on them, but not during an attempt', async () => {
        outboxPendingCount.value = 1;
        await failFor(10);
        const attempts = requestUpload.mock.calls.length;
        expect(attempts).toBeGreaterThan(0);

        await failFor(10);
        expect(requestUpload.mock.calls.length).toBeGreaterThan(attempts);

        requestUpload.mockClear();
        await report({ uploading: true });
        await failFor(20);
        expect(requestUpload).not.toHaveBeenCalled();
    });

    it('also leave when the sync service answers with an error that the browser can read', async () => {
        outboxPendingCount.value = 1;
        await report({ connecting: false, downloadError: new Error('HTTP Service Unavailable') });
        await vi.advanceTimersByTimeAsync(5_000);

        expect(requestUpload).toHaveBeenCalled();
    });

    it.each([
        ['nothing waits', () => (outboxPendingCount.value = 0)],
        ['the sync is connected: PowerSync tries again alone', () => report({ connected: true, uploadError: CUT })],
    ])('are not asked for when %s', async (_case, change) => {
        outboxPendingCount.value = 1;
        await change();
        await vi.advanceTimersByTimeAsync(30_000);

        expect(requestUpload).not.toHaveBeenCalled();
    });
});

it('shows a short « Connecting… », never a failure, when the tab that held the database closes', async () => {
    await report({ hasSynced: true, connected: true });
    const closed = { name: 'ConnectionClosedError', message: 'Called operation on closed remote' } as Error;

    await report({ connected: false, downloadError: closed });
    await vi.advanceTimersByTimeAsync(5_000);
    await settleDialogs();
    expect(header()).toBe('Sync status. Connecting…');
    expect(wrapper.find('.q-badge').exists()).toBe(false);

    await vi.advanceTimersByTimeAsync(10_000);
    await settleDialogs();
    expect(header()).toContain('Saved data only');
    expect(redMark()).toBe(true);
});
