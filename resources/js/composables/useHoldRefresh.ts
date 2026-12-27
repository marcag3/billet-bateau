import { onBeforeUnmount, onMounted, watch } from 'vue';

/**
 * Reads bookings on hold again when they may have changed: at the end of the hold, and when the guest comes back to the
 * page or to the network.
 */
export function useHoldRefresh(expiresAt: () => string | null | undefined, refresh: () => void): void {
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

    function onVisibilityChange(): void {
        if (document.visibilityState === 'visible') {
            refresh();
        }
    }

    watch(
        expiresAt,
        (deadline) => {
            clearTimeout(deadlineTimer);
            const delay = deadline == null ? 0 : Date.parse(deadline) - Date.now();
            if (delay > 0) {
                // One second later: the server must see it as passed too.
                deadlineTimer = setTimeout(refresh, delay + 1000);
            }
        },
        { immediate: true },
    );

    onMounted(() => {
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('online', onVisibilityChange);
    });

    onBeforeUnmount(() => {
        clearTimeout(deadlineTimer);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('online', onVisibilityChange);
    });
}
