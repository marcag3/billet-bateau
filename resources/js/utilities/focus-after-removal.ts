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
 * To call before a notice leaves the page. When it has the focus (its « Try again » button), the browser would
 * drop it: it goes to the title of the page, above what the notice makes room for.
 */
export function moveFocusToPageTitle(notice: HTMLElement): void {
    if (!notice.contains(document.activeElement)) {
        return;
    }

    const page = notice.closest<HTMLElement>('.q-page');

    void nextTick(() => {
        const target = page?.querySelector<HTMLElement>('h1') ?? page;
        // The person may have left the page meanwhile.
        if (target?.isConnected) {
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
        }
    });
}
