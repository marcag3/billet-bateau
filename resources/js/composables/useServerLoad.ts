import { onScopeDispose, readonly, ref, shallowRef, watch } from 'vue';
import { syncHealthSnapshot } from '../powersync/sync-health-state';
import { isServerUnreachable, ServerUnreachableError } from '../services/http.client';

/** Past this, the page says that it needs a connection. A later answer still counts. */
export const ANSWER_TIMEOUT_MS = 10_000;

/**
 * For what only the server knows: loads it, and loads it again when the network returns after a failure.
 * What was loaded stays when a later attempt fails. `load()` never rejects: see `error`.
 */
export function useServerLoad<T>(request: () => Promise<T>) {
    const data = shallowRef<T | null>(null);
    const error = shallowRef<unknown>(null);
    const isLoading = ref(false);
    let latestAttempt = 0;
    let hasNetworkReturned = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load(): Promise<void> {
        const attempt = ++latestAttempt;
        hasNetworkReturned = false;
        isLoading.value = true;
        clearTimeout(timer);
        timer = setTimeout(() => {
            error.value = new ServerUnreachableError('in time');
            isLoading.value = false;
        }, ANSWER_TIMEOUT_MS);

        try {
            const answer = await request();
            if (attempt !== latestAttempt) {
                return;
            }
            data.value = answer;
            error.value = null;
        } catch (cause) {
            if (attempt !== latestAttempt) {
                return;
            }
            error.value = cause;
        }

        clearTimeout(timer);
        isLoading.value = false;

        if (hasNetworkReturned) {
            onNetworkReturn();
        }
    }

    function onNetworkReturn(): void {
        if (isLoading.value) {
            hasNetworkReturned = true;
        } else if (isServerUnreachable(error.value)) {
            void load();
        }
    }

    /** Forgets everything, such as before another program is shown. */
    function reset(): void {
        latestAttempt += 1;
        clearTimeout(timer);
        data.value = null;
        error.value = null;
        isLoading.value = false;
    }

    function onVisibilityChange(): void {
        if (document.visibilityState === 'visible') {
            onNetworkReturn();
        }
    }

    // A Wi-Fi without Internet, or with a login page, does not change what the browser says: the sync does, and
    // so does a person who comes back to the page.
    watch(
        () => syncHealthSnapshot.value.connected,
        (isConnected) => {
            if (isConnected) {
                onNetworkReturn();
            }
        },
    );
    window.addEventListener('online', onNetworkReturn);
    document.addEventListener('visibilitychange', onVisibilityChange);

    onScopeDispose(() => {
        reset();
        window.removeEventListener('online', onNetworkReturn);
        document.removeEventListener('visibilitychange', onVisibilityChange);
    });

    return { data, error: readonly(error), isLoading: readonly(isLoading), load, reset };
}
