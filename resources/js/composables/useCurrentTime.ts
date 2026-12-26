import { onUnmounted, readonly, ref, type Ref } from 'vue';

/** Current time in ms, refreshed on an interval, for UI that depends on the clock. */
export function useCurrentTime(intervalMs = 10_000): Readonly<Ref<number>> {
    const now = ref(Date.now());
    const timer = setInterval(() => {
        now.value = Date.now();
    }, intervalMs);

    onUnmounted(() => clearInterval(timer));

    return readonly(now);
}
