import { computed, ref } from 'vue';

/**
 * Whether a form differs from its first values. One that edits a saved row asks `useSavedValues()` instead.
 *
 * @param values As they are saved: ids go through `inAnyOrder()`.
 */
export function useFormBaseline(values: () => unknown) {
    const snapshot = () => JSON.stringify(values());
    const baseline = ref(snapshot());

    const hasChanges = computed(() => snapshot() !== baseline.value);

    /** Call it once the form holds its first values, or is saved. */
    function markUnchanged(): void {
        baseline.value = snapshot();
    }

    return { hasChanges, markUnchanged };
}
