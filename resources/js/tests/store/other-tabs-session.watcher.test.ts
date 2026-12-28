import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AUTH_MARKER_STORAGE_KEY } from '../../store/auth.store';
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
