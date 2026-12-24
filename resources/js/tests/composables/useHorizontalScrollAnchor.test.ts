import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref, useTemplateRef } from 'vue';
import { useHorizontalScrollAnchor } from '../../composables/useHorizontalScrollAnchor';
import { mockLaneLayout } from '../mocks/lane-layout';

enableAutoUnmount(afterEach);

const Lane = defineComponent({
    setup() {
        const trips = ref(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
        const lane = useTemplateRef<HTMLElement>('lane');
        useHorizontalScrollAnchor(() => lane.value, 'section', trips);
        return { trips };
    },
    template: `
        <div ref="lane" data-lane>
            <section v-for="trip in trips" :key="trip" :id="trip"><button /></section>
        </div>
    `,
});

/** Two cards of 300 px fit in the lane. */
async function change(scrollLeft: number, trips: string[], focused?: string) {
    const wrapper = mount(Lane, { attachTo: document.body });
    const lane = wrapper.element as HTMLElement;
    lane.scrollLeft = scrollLeft;
    if (focused) {
        wrapper.get<HTMLElement>(`#${focused} button`).element.focus();
    }
    wrapper.vm.trips = trips;
    await nextTick();

    return lane.scrollLeft;
}

describe('useHorizontalScrollAnchor', () => {
    beforeEach(() => mockLaneLayout({ laneWidth: 700, itemWidth: 300 }));
    afterEach(() => vi.restoreAllMocks());

    it('keeps the cards in view in place when others are added or removed before them', async () => {
        expect(await change(600, ['x', 'y', 'a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe(1200);
        expect(await change(600, ['b', 'c', 'd', 'e', 'f', 'g'])).toBe(300);
    });

    it('does not move for a change after the cards in view', async () => {
        expect(await change(600, ['a', 'b', 'c', 'd', 'x', 'e', 'f', 'g'])).toBe(600);
    });

    it('keeps the card with the focus in place first', async () => {
        expect(await change(600, ['a', 'b', 'c', 'x', 'd', 'e', 'f', 'g'], 'd')).toBe(900);
    });

    it('puts the next card in the place of those that are gone', async () => {
        expect(await change(600, ['b', 'e', 'f', 'g'])).toBe(300);
    });
});
