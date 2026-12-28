import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AUTH_MARKER_STORAGE_KEY } from '../../store/auth-marker';
import { watchOtherTabsSession } from '../../store/other-tabs-session.watcher';

const followOtherTabs = vi.fn(async () => undefined);
let stop: () => void;

beforeEach(() => {
    followOtherTabs.mockClear();
    stop = watchOtherTabsSession({ followOtherTabs });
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

it('checks what a sleeping tab did not hear of, once it is back on screen', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(followOtherTabs).not.toHaveBeenCalled();

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(followOtherTabs).toHaveBeenCalledOnce();
    visibility.mockRestore();
});
