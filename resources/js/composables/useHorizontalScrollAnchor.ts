import { watch, type WatchSource } from 'vue';

/**
 * Keeps what someone looks at in place when items are added or removed before it, as a browser does
 * for a vertical list only.
 *
 * The item that stays in place is the one with the focus, else the first one in full view. If all of
 * those are gone, the next item takes the place of the first one.
 *
 * @param lane Element that scrolls sideways.
 * @param itemSelector Its items, from left to right. Vue must keep the element of an item that stays.
 * @param changes What adds or removes items.
 */
export function useHorizontalScrollAnchor(
    lane: () => HTMLElement | null,
    itemSelector: string,
    changes: WatchSource,
): void {
    let anchors: { item: Element; left: number }[] = [];

    function remember(): void {
        const element = lane();
        if (element === null) {
            anchors = [];
            return;
        }
        const view = element.getBoundingClientRect();
        const items = [...element.querySelectorAll(itemSelector)].map((item) => ({
            item,
            rect: item.getBoundingClientRect(),
        }));
        // eslint-disable-next-line no-restricted-properties -- It scrolls, and moves no focus.
        const focused = items.filter(({ item }) => item.contains(document.activeElement));
        // Half a pixel off is still in full view: positions are not whole on every screen.
        const inView = items.filter(
            ({ rect }) => rect.left >= view.left - 1 && rect.right <= view.right + 1,
        );
        const firstLeft = inView[0]?.rect.left ?? view.left;
        const next = items.filter(({ rect }) => rect.left > firstLeft);

        anchors = [
            ...[...focused, ...inView].map(({ item, rect }) => ({ item, left: rect.left })),
            ...next.map(({ item }) => ({ item, left: firstLeft })),
        ];
    }

    function restore(): void {
        const element = lane();
        const anchor = anchors.find(({ item }) => item.isConnected);
        if (element === null || anchor === undefined) {
            return;
        }
        const moved = anchor.item.getBoundingClientRect().left - anchor.left;
        // Writing the position stops a scroll in progress, so only do it when needed.
        if (Math.abs(moved) >= 1) {
            element.scrollLeft += moved;
        }
    }

    watch(changes, remember, { flush: 'pre' });
    watch(changes, restore, { flush: 'post' });
}
