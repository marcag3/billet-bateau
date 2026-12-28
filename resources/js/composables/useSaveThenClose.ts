import { computed, onScopeDispose, ref } from 'vue';

/**
 * For a dialog that closes only once its answer is saved. A refusal leaves it open, to send the answer again. A double
 * click counts once: the buttons stay a moment while the dialog closes.
 */
export function useSaveThenClose(close: () => void) {
    const state = ref<'open' | 'saving' | 'refused' | 'over'>('open');

    /** Its page may go during the save: nothing is then left to close. */
    let isGone = false;
    onScopeDispose(() => {
        isGone = true;
    });

    /** @param save Returns whether the dialog can close. */
    async function send(save: () => Promise<boolean>): Promise<void> {
        if (isSent.value) {
            return;
        }
        let isOver = false;
        state.value = 'saving';
        try {
            isOver = await save();
        } finally {
            state.value = isOver ? 'over' : 'refused';
        }
        if (isOver && !isGone) {
            close();
        }
    }

    /** From the click, unless the answer is refused. */
    const isSent = computed(() => state.value === 'saving' || state.value === 'over');

    return {
        isSaving: computed(() => state.value === 'saving'),
        isSent,
        isRefused: computed(() => state.value === 'refused'),
        send,
        /** For a dialog that opens again. */
        reset: () => {
            state.value = 'open';
        },
    };
}
