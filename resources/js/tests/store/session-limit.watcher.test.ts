import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SESSION_CONFIRMATION_STORAGE_KEY } from '../../store/session-confirmation';
import { watchSessionLimit } from '../../store/session-limit.watcher';

const checkSessionLimit = vi.fn(async () => undefined);
let stop: () => void;

function setVisibility(state: DocumentVisibilityState): void {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
    vi.useFakeTimers();
    stop = watchSessionLimit({ checkSessionLimit });
    checkSessionLimit.mockClear();
});

afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('checks the limit every minute', () => {
    vi.advanceTimersByTime(180_000);

    expect(checkSessionLimit).toHaveBeenCalledTimes(3);
});

it('checks as soon as the app comes back to the foreground', () => {
    setVisibility('hidden');
    expect(checkSessionLimit).not.toHaveBeenCalled();

    setVisibility('visible');
    expect(checkSessionLimit).toHaveBeenCalledOnce();
});

it('follows what another tab records, and nothing else', () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'app.locale' }));
    expect(checkSessionLimit).not.toHaveBeenCalled();

    window.dispatchEvent(new StorageEvent('storage', { key: SESSION_CONFIRMATION_STORAGE_KEY }));
    expect(checkSessionLimit).toHaveBeenCalledOnce();
});
