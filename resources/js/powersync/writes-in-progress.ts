import { computed, ref } from 'vue';
import { endOf } from '../utilities/turn-queue';

/** A write never ends when the local database closes under it. The forms then follow what the screen shows. */
const MAX_WRITE_MS = 10_000;

const writeCount = ref(0);

/**
 * Whether this tab shows changes that the device has not saved yet, and may still take back. A row shows them at once,
 * but no form fills, resets, locks or closes because of them: see `useFollowedRow()` and `useSettledRow()`.
 */
export const isWritingLocally = computed(() => writeCount.value > 0);

/** For `writeTogether()`, the only one to write. The work must be over only once the refused changes left the screen. */
export function whileWriting<T>(work: () => Promise<T>): Promise<T> {
    // Counted before the first change shows.
    writeCount.value += 1;
    const result = work();
    void endOf(result, MAX_WRITE_MS).then(() => {
        writeCount.value -= 1;
    });

    return result;
}
