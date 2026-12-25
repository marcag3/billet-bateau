import { nextTick, watch, type WatchSource } from 'vue';

const ANCHOR = '[data-focus-anchor]';

/**
 * Keeps the keyboard focus on the control panel. A browser drops the focus when an update removes the
 * focused button (the guest is checked in) or moves its line (guests on board come first).
 *
 * The focus goes back to the same button unless it is disabled, else to an element with `data-focus-anchor`: the name or the
 * group before it in the list, else the title of its trip, else the title of the next trip (the
 * previous one after the last), else the message of an empty day. An anchor must do nothing risky,
 * since Enter may be pressed twice. A button outside the cards belongs to the trip whose section id is in
 * its `data-trip-section`.
 *
 * @param root Element that holds the anchors, and stays on the page.
 * @param changes What can add, move or remove buttons, or open a dialog.
 */
export function useControlPanelFocus(root: () => HTMLElement | null, changes: WatchSource[]) {
    let focused: HTMLElement | null = null;
    let fallbacks: HTMLElement[] = [];
    let isInPanel = false;
    let byKeyboard = false;

    function remember(): void {
        const active = document.activeElement;
        isInPanel = active instanceof HTMLElement && root()?.contains(active) === true;
        if (isInPanel) {
            focused = active as HTMLElement;
            fallbacks = fallbacksOf(focused);
            byKeyboard = focused.matches(':focus-visible');
        } else if (isFocusLost()) {
            focused = null;
        }
    }

    function fallbacksOf(element: HTMLElement): HTMLElement[] {
        const anchorsBefore = [
            ...(element.closest('.q-list')?.querySelectorAll<HTMLElement>(ANCHOR) ?? []),
        ].filter(
            (anchor) =>
                anchor !== element &&
                (anchor.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        );
        const trips = [...(root()?.querySelectorAll('section') ?? [])];
        const index = trips.findIndex(
            (trip) => trip.contains(element) || trip.id === element.dataset.tripSection,
        );
        const start = Math.max(index, 0);
        const titles = [...trips.slice(start), ...trips.slice(0, start).reverse()]
            .map((trip) => trip.querySelector<HTMLElement>(ANCHOR))
            .filter((title) => title !== null);

        return [...anchorsBefore.reverse(), ...titles];
    }

    function restore(): void {
        if (focused === null || !isFocusLost()) {
            return;
        }
        const target =
            [focused, ...fallbacks].find((element) => element.isConnected && !element.matches(':disabled')) ??
            root()?.querySelector<HTMLElement>(ANCHOR);
        // Someone who taps or clicks keeps the view where it is.
        target?.focus({ preventScroll: !byKeyboard });
    }

    watch(changes, remember, { flush: 'pre' });
    watch(
        changes,
        () => {
            if (isInPanel) {
                restore();
            }
        },
        { flush: 'post' },
    );

    /** For the `hide` event of a dialog: Quasar loses the focus if the button that opened it is gone. */
    async function restoreAfterDialog(): Promise<void> {
        await nextTick();
        restore();
    }

    return { restoreAfterDialog };
}

function isFocusLost(): boolean {
    const active = document.activeElement;

    return active === null || active === document.body || !active.isConnected;
}
