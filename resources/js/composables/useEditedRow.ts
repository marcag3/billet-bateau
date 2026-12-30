import { computed, shallowRef } from 'vue';

/**
 * The row that a dialog edits, as it is now: the one that it was opened with is a copy, which hides what another device
 * changes meanwhile. That copy stays when the row is deleted. Null for a new row.
 *
 * @param rows Those of the list. Null until they are loaded.
 */
export function useEditedRow<T extends { id: string }>(rows: () => readonly T[] | null) {
    const openedRow = shallowRef<T | null>(null);
    const editedRow = computed(() => {
        const opened = openedRow.value;

        return opened && (rows()?.find(({ id }) => id === opened.id) ?? opened);
    });

    return { openedRow, editedRow };
}
