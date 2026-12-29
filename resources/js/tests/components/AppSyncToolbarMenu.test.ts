import type { SyncStatus } from '@powersync/common';
import { mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppSyncToolbarMenu from '../../components/AppSyncToolbarMenu.vue';
import { hasBootstrappedCollection, outboxPendingCount } from '../../powersync/powersync-runtime-state';
import { toAppServerSyncError } from '../../powersync/sync-error';
import {
    recordSyncFacts,
    recordSyncStatus,
    resetSyncFacts,
    trackBrowserOnline,
} from '../../powersync/sync-health-state';
import { uploadQueueBlock } from '../../powersync/upload-queue-block';
import { quasarOptions } from '../../quasar.options';
import { JsonRequestError } from '../../services/http.client';
import { useAuthStore } from '../../store/auth.store';
import { i18n } from '../../utilities/i18n';
import { settleDialogs } from '../mocks/dialogs';

const NETWORK_ERROR = { name: 'TypeError', message: 'network error' } as Error;
const WILL_LEAVE = 'Your changes will be sent when the network is back';
const STUCK = 'Your changes are not leaving this device';
const NOT_ARRIVING = 'A technical problem keeps the server data from arriving.';
const SESSION_EXPIRED = 'Your session expired. Please sign in again.';

let wrapper: VueWrapper;
let isOnline: boolean;

/** What PowerSync reports, as the app receives it. */
async function report(overrides: Partial<SyncStatus>): Promise<void> {
    recordSyncStatus({
        connected: false,
        connecting: false,
        hasSynced: true,
        uploading: false,
        downloading: false,
        statusForPriority: () => ({ hasSynced: true }),
        ...overrides,
    } as SyncStatus);
    await settleDialogs();
}

async function setOnline(next: boolean): Promise<void> {
    isOnline = next;
    window.dispatchEvent(new Event(next ? 'online' : 'offline'));
    await settleDialogs();
}

async function openMenu(): Promise<string> {
    await wrapper.get('button').trigger('click');
    await settleDialogs();

    return document.querySelector('.sync-panel')?.textContent ?? '';
}

const redMark = () => wrapper.find('.q-badge.bg-negative').exists();
const accessibleName = () => wrapper.get('button').attributes('aria-label');

beforeEach(() => {
    vi.useFakeTimers();
    isOnline = true;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => isOnline);
    useAuthStore().$patch({ user: { id: 'user' } as never, isAuthenticated: true });
    trackBrowserOnline();
    hasBootstrappedCollection.value = true;
    wrapper = mount(AppSyncToolbarMenu, {
        attachTo: document.body,
        global: { plugins: [[Quasar, quasarOptions], i18n], stubs: { AppUploadNoticesDialog: true } },
    });
});

afterEach(() => {
    wrapper.unmount();
    hasBootstrappedCollection.value = false;
    outboxPendingCount.value = 0;
    uploadQueueBlock.value = null;
    resetSyncFacts();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('a short cut', () => {
    it.each([
        ['a cut of the open stream', NETWORK_ERROR],
        ['an error that the app does not know', new Error('Something odd')],
    ])('shows no red mark after %s', async (_name, downloadError) => {
        await report({ connected: true });
        await report({ connected: true, downloadError });
        expect(redMark()).toBe(false);

        await report({ downloadError });
        await vi.advanceTimersByTimeAsync(5_000);
        await report({ connecting: true, downloadError });
        expect(redMark()).toBe(false);
        await openMenu();
        expect(document.querySelector('.sync-panel .text-negative')).toBeNull();

        await report({ connected: true });
        expect(redMark()).toBe(false);
    });

    it('shows no red mark on a device that never synced', async () => {
        await report({ hasSynced: false, downloadError: NETWORK_ERROR });

        expect(redMark()).toBe(false);
    });

    it('shows no red mark when an upload is cut with the stream', async () => {
        outboxPendingCount.value = 6;
        await report({ uploadError: NETWORK_ERROR });
        recordSyncFacts({ serverAnswers: false });
        await settleDialogs();

        expect(redMark()).toBe(false);
        expect(await openMenu()).toContain(WILL_LEAVE);
        expect(document.querySelector('.sync-panel .text-negative')).toBeNull();
    });
});

describe('offline', () => {
    it('says that the changes will leave, and keeps the error and the number in the technical details', async () => {
        outboxPendingCount.value = 6;
        await setOnline(false);
        await report({ uploadError: new TypeError('Failed to fetch') });

        const panel = await openMenu();
        const [visible, details] = panel.split('Technical details');

        expect(visible).toContain(WILL_LEAVE);
        expect(visible).not.toMatch(/Failed to fetch|6/);
        expect(details).toContain('Failed to fetch');
        expect(details).toContain('6');
        expect(redMark()).toBe(false);
        expect(wrapper.text()).not.toContain('6');
        expect(accessibleName()).toBe('Sync status. Offline. Changes are waiting to be sent');
    });

    it('promises nothing when nothing waits', async () => {
        await setOnline(false);
        await report({ downloadError: new TypeError('Failed to fetch') });

        expect(await openMenu()).not.toContain(WILL_LEAVE);
        expect(accessibleName()).toBe('Sync status. Offline');
    });

    it('stops saying it once everything left', async () => {
        outboxPendingCount.value = 6;
        await setOnline(false);
        await report({ uploadError: NETWORK_ERROR });
        await openMenu();

        await setOnline(true);
        outboxPendingCount.value = 0;
        await report({ connected: true });

        expect(document.querySelector('.sync-panel')?.textContent).not.toContain(WILL_LEAVE);
    });
});

describe('a server out of reach while the browser believes it is online', () => {
    it('becomes red once the changes have waited for five minutes, without any new event', async () => {
        outboxPendingCount.value = 1;
        await report({ uploadError: NETWORK_ERROR });

        await vi.advanceTimersByTimeAsync(4 * 60_000);
        expect(redMark()).toBe(false);

        await vi.advanceTimersByTimeAsync(60_000);
        expect(redMark()).toBe(true);
        expect(accessibleName()).toContain(STUCK);
        expect(await openMenu()).toContain(STUCK);
        expect(document.querySelector('.sync-panel')?.textContent).not.toContain(WILL_LEAVE);

        outboxPendingCount.value = 0;
        await report({ connected: true });
        expect(redMark()).toBe(false);
    });

    it('shows no red mark when the token expired during the cut, and is renewed', async () => {
        await report({ downloadError: NETWORK_ERROR });
        await vi.advanceTimersByTimeAsync(10 * 60_000);

        await report({ connecting: true, downloadError: new Error('HTTP Unauthorized: JWT has expired') });
        await vi.advanceTimersByTimeAsync(5_000);
        expect(redMark()).toBe(false);

        await vi.advanceTimersByTimeAsync(10_000);
        expect(redMark()).toBe(true);
    });

    it('stays without a red mark when nothing waits', async () => {
        await report({ downloadError: NETWORK_ERROR });
        await vi.advanceTimersByTimeAsync(10 * 60_000);

        expect(redMark()).toBe(false);
        expect(accessibleName()).toBe('Sync status. Offline');
    });

    it('counts again from the return of the network', async () => {
        outboxPendingCount.value = 1;
        await report({ uploadError: NETWORK_ERROR });
        await setOnline(false);
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        expect(redMark()).toBe(false);

        await setOnline(true);
        expect(redMark()).toBe(false);
    });
});

describe('a real failure', () => {
    it('is red as soon as the server fails on the changes', async () => {
        outboxPendingCount.value = 6;
        uploadQueueBlock.value = { since: '2026-07-01T14:00:00Z', serverAnswered: true, failedTries: null };
        await report({ connected: true, uploadError: toAppServerSyncError(new Error('Server Error')) });

        expect(redMark()).toBe(true);
        const [visible] = (await openMenu()).split('Technical details');
        expect(visible).toContain('The server cannot save your changes');
        expect(visible).not.toContain('6 ');
    });

    it('is not a short deploy, during which only the proxy of the server answers, but is one that lasts', async () => {
        const failFor = (durationMs: number) => {
            const firstMs = Date.now() - durationMs;
            uploadQueueBlock.value = { since: null, serverAnswered: false, failedTries: { firstMs, firstFaultMs: firstMs, lastMs: Date.now() } };
        };
        outboxPendingCount.value = 1;
        failFor(14_000);
        await report({ connected: true, uploadError: toAppServerSyncError(new JsonRequestError('Bad Gateway', 502)) });
        expect(redMark()).toBe(false);
        expect(accessibleName()).toBe('Sync status. Uploading changes…');

        failFor(15_000);
        await report({});
        expect(redMark()).toBe(true);
        expect((await openMenu()).split('Technical details')[0]).toContain('Your changes could not be sent');
    });

    it('is red as soon as the session expired, and asks to sign in again', async () => {
        await report({ connected: true, uploadError: toAppServerSyncError(new JsonRequestError('Unauthenticated.', 401)) });
        expect(redMark()).toBe(false);

        useAuthStore().$patch({ requiresReauthentication: true });
        await settleDialogs();

        expect(redMark()).toBe(true);
        expect(accessibleName()).toBe('Sync status. Session expired. Error, open the menu');
        const [visible, details] = (await openMenu()).split('Technical details');
        expect(visible).toContain(SESSION_EXPIRED);
        expect(visible).not.toMatch(/Unauthenticated|technical problem/);
        expect(details).toContain('Unauthenticated.');
    });

    it('is red once a download error lasts, without any new event', async () => {
        await report({ connected: true, downloadError: new Error('Something odd') });
        await vi.advanceTimersByTimeAsync(15_000);

        expect(redMark()).toBe(true);
        const [visible, details] = (await openMenu()).split('Technical details');
        expect(visible).toContain(NOT_ARRIVING);
        expect(visible).not.toContain('Something odd');
        expect(details).toContain('Something odd');
    });

    it('is red when an upload fails for another reason', async () => {
        outboxPendingCount.value = 1;
        await report({
            connected: true,
            uploadError: toAppServerSyncError(new Error('Upload response does not match the entries sent.')),
        });

        expect(redMark()).toBe(true);
        const [visible, details] = (await openMenu()).split('Technical details');
        expect(visible).toContain('Your changes could not be sent');
        expect(visible).toContain('the app tries again on its own');
        expect(visible).not.toContain('Live sync');
        expect(visible).not.toContain('Upload response');
        expect(details).toContain('Upload response does not match');
    });

    it('is not a sent change whose upload the sync service did not hear of', async () => {
        const uploadError = new Error('Received 503 - Service Unavailable when getting from /write-checkpoint2.json');
        await report({ connected: true, uploadError });
        await vi.advanceTimersByTimeAsync(60_000);

        expect(redMark()).toBe(false);
        expect(await openMenu()).not.toContain('could not be sent');
    });
});
