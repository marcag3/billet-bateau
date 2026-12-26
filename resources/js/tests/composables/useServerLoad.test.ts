import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, type EffectScope } from 'vue';
import { ANSWER_TIMEOUT_MS, useServerLoad } from '../../composables/useServerLoad';
import { publishSyncHealthSnapshot, resetSyncHealthSnapshot } from '../../powersync/sync-health-state';
import { JsonRequestError, ServerUnreachableError } from '../../services/http.client';

const noNetwork = () => new ServerUnreachableError('/api/members');

let scope: EffectScope;
const request = vi.fn<() => Promise<string>>();

function open() {
    scope = effectScope();
    return scope.run(() => useServerLoad(request))!;
}

/** The browser saw nothing: only the sync notices that a Wi-Fi has Internet again. */
async function reconnectSync(): Promise<void> {
    publishSyncHealthSnapshot({ connected: false });
    await flushPromises();
    publishSyncHealthSnapshot({ connected: true });
    await flushPromises();
}

async function goOnline(): Promise<void> {
    window.dispatchEvent(new Event('online'));
    await flushPromises();
}

beforeEach(() => {
    vi.useFakeTimers();
    request.mockReset();
    resetSyncHealthSnapshot();
});

afterEach(() => {
    scope.stop();
    vi.useRealTimers();
});

describe('useServerLoad', () => {
    it.each([
        ['the browser is online again', goOnline],
        ['the sync reaches the server again', reconnectSync],
    ])('loads again when %s, even after two failures in a row', async (_name, networkReturns) => {
        request.mockRejectedValueOnce(noNetwork()).mockRejectedValueOnce(noNetwork()).mockResolvedValue('members');
        const page = open();
        await page.load();
        expect(page.data.value).toBeNull();
        expect(page.error.value).toBeInstanceOf(ServerUnreachableError);

        await networkReturns();
        expect(page.error.value).toBeInstanceOf(ServerUnreachableError);
        expect(request).toHaveBeenCalledTimes(2);

        await networkReturns();
        expect(page.data.value).toBe('members');
        expect(page.error.value).toBeNull();

        await networkReturns();
        expect(request).toHaveBeenCalledTimes(3);
    });

    it('does not miss a network that returns while an attempt is failing', async () => {
        let fail: (error: Error) => void = () => undefined;
        request
            .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
            .mockResolvedValue('members');
        const page = open();
        void page.load();

        await goOnline();
        fail(noNetwork());
        await flushPromises();

        expect(page.data.value).toBe('members');
        expect(page.isLoading.value).toBe(false);
    });

    it('does not load again by itself what the server refused', async () => {
        request.mockRejectedValue(new JsonRequestError('Server Error', 500));
        const page = open();
        await page.load();

        await goOnline();
        await reconnectSync();

        expect(request).toHaveBeenCalledTimes(1);
    });

    it('keeps what was loaded when a later attempt fails', async () => {
        request.mockResolvedValueOnce('members').mockRejectedValue(noNetwork());
        const page = open();
        await page.load();
        await page.load();

        expect(page.data.value).toBe('members');
        expect(page.error.value).toBeInstanceOf(ServerUnreachableError);
    });

    it('stops waiting for a network that never answers, and still takes a late answer', async () => {
        let answer: (value: string) => void = () => undefined;
        request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
        const page = open();
        void page.load();

        await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS);
        expect(page.error.value).toBeInstanceOf(ServerUnreachableError);
        expect(page.isLoading.value).toBe(false);

        answer('members');
        await flushPromises();
        expect(page.data.value).toBe('members');
        expect(page.error.value).toBeNull();
    });

    it('ignores the answer about what the page showed before', async () => {
        let answer: (value: string) => void = () => undefined;
        request
            .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
            .mockResolvedValue('members of B');
        const page = open();
        void page.load();
        page.reset();
        await page.load();

        answer('members of A');
        await flushPromises();
        expect(page.data.value).toBe('members of B');
    });
});
