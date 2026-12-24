import { vi } from 'vitest';

/**
 * happy-dom has no layout. This one puts every `section` and `li` side by side in the element with
 * `data-lane`, or in the parent of the list, and moves them with its `scrollLeft`.
 */
export function mockLaneLayout({ laneWidth, itemWidth }: { laneWidth: number; itemWidth: number }): void {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const item = this.closest('section, li');
        const lane = item?.closest('[data-lane]') ?? item?.parentElement?.parentElement;
        if (item == null || lane == null) {
            return new DOMRect(0, 0, laneWidth, 800);
        }
        const index = [...lane.querySelectorAll(item.tagName)].indexOf(item);
        return new DOMRect(index * itemWidth - lane.scrollLeft, 200, itemWidth, 720);
    });
}
