import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestJson, SessionChangedError } from '../../services/http.client';
import { sendPublicJson } from '../../services/publicApi';
import { AUTH_MARKER_STORAGE_KEY, SESSION_CHANGE_STORAGE_KEY } from '../../store/auth-marker';
import { watchOtherTabsSession, watchSessionChanges } from '../../store/other-tabs-session.watcher';

const followOtherTabs = vi.fn(async () => undefined);
const revalidateAfterReconnect = vi.fn(async () => true);
let stop: () => void;

beforeEach(() => {
    followOtherTabs.mockClear();
    revalidateAfterReconnect.mockClear();
    stop = watchOtherTabsSession({ followOtherTabs, revalidateAfterReconnect });
});

afterEach(() => stop());

it.each([
    ['another tab signs in or out', AUTH_MARKER_STORAGE_KEY, 1],
    ['the storage is cleared', null, 1],
    ['another tab stores something else', 'app.locale', 0],
])('when %s', (_case, key, calls) => {
    window.dispatchEvent(new StorageEvent('storage', { key }));

    expect(followOtherTabs).toHaveBeenCalledTimes(calls);
});

it('drops what waits under the session of before, and asks what the server did of it, when another tab signs in or out', async () => {
    vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)))));
    const request = requestJson('/api/anything');

    window.dispatchEvent(new StorageEvent('storage', { key: SESSION_CHANGE_STORAGE_KEY }));

    await expect(request).rejects.toBeInstanceOf(SessionChangedError);
    expect(revalidateAfterReconnect).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
});

it('drops what a page of guests waits for too, which has the same session as staff', async () => {
    stop();
    stop = watchSessionChanges();
    vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)))));
    const booking = sendPublicJson('POST', '/api/public/programs/lake/bookings');

    window.dispatchEvent(new StorageEvent('storage', { key: SESSION_CHANGE_STORAGE_KEY }));

    await expect(booking).rejects.toBeInstanceOf(SessionChangedError);
    vi.unstubAllGlobals();
});

it('checks what a sleeping tab did not hear of, once it is back on screen', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(followOtherTabs).not.toHaveBeenCalled();

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(followOtherTabs).toHaveBeenCalledOnce();
    visibility.mockRestore();
});
