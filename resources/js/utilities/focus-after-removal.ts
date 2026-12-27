import { nextTick } from 'vue';

/**
 * To call before a row leaves a list or a table. When the row has the focus (its « Delete » button, once the
 * confirmation is closed), the browser would drop it: it goes to the row that takes its place, else to the list,
 * which then says that it is empty.
 */
export function moveFocusFromRow(row: HTMLElement): void {
    if (!row.contains(document.activeElement)) {
        return;
    }

    const neighbor = row.nextElementSibling ?? row.previousElementSibling;
    const list = row.closest<HTMLElement>('.q-list, .q-table__container');

    void nextTick(() => {
        const target = neighbor?.isConnected
            ? neighbor.querySelector<HTMLElement>('a[href], button:not([disabled])')
            : null;
        if (target != null) {
            target.focus();
        } else if (list?.isConnected) {
            list.tabIndex = -1;
            list.focus({ preventScroll: true });
        }
    });
}

/**
 * To call before a dialog opens. The dialog gives the focus back to the button that opened it, unless that button
 * left the page meanwhile, for example because a trip left. What this returns, once the dialog is closed, then
 * moves the focus to the button that opens the row of that button, or to the title of its section.
 */
export function keepFocusNear(opener: Element | null): () => void {
    const place = opener?.closest('tr, article, section');

    return () => {
        const active = document.activeElement;
        if (place?.isConnected && (active === null || active === document.body)) {
            place.querySelector<HTMLElement>('[data-row-id], [data-focus-anchor]')?.focus({ preventScroll: true });
        }
    };
}

/**
 * To call before a notice or the main button of a page leaves it. When it has the focus (the « Try again » button of
 * the notice), the browser would drop it: it goes to the title of the page, which says what is there now.
 *
 * Give that button `loading` without `disable`: the browser drops the focus of a disabled button at once.
 */
export function moveFocusToPageTitle(removed: HTMLElement): void {
    if (!removed.contains(document.activeElement)) {
        return;
    }

    const page = removed.closest<HTMLElement>('.q-page');

    void nextTick(() => {
        const target = page?.querySelector<HTMLElement>('h1') ?? page;
        // The person may have left the page meanwhile.
        if (target?.isConnected) {
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
        }
    });
}
