import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import { useOpeningScroll } from '../../composables/useOpeningScroll';

enableAutoUnmount(afterEach);

function openDay(firstTarget: string | null) {
    const day = ref('today');
    const target = ref(firstTarget);
    const scrollToTrip = vi.fn();
    const wrapper = mount(
        defineComponent({
            setup: () => useOpeningScroll(day, target, scrollToTrip),
            template: '<div><button /><section><h2 tabindex="-1" /></section></div>',
        }),
        { attachTo: document.body },
    );

    return { wrapper, day, target, scrollToTrip };
}

describe('useOpeningScroll', () => {
    it('scrolls once, and a sync that changes the target does not scroll again', async () => {
        const { target, scrollToTrip } = openDay('14:30');

        target.value = '15:00';
        await nextTick();

        expect(scrollToTrip.mock.calls).toEqual([['14:30']]);
    });

    it('waits for the trips when they arrive after the page', async () => {
        const { target, scrollToTrip } = openDay(null);
        expect(scrollToTrip).not.toHaveBeenCalled();

        target.value = '14:30';
        await nextTick();

        expect(scrollToTrip.mock.calls).toEqual([['14:30']]);
    });

    it.each(['pointerdown', 'wheel', 'keydown'])(
        'leaves the view alone after a %s before the trips arrive',
        async (type) => {
            const { target, scrollToTrip } = openDay(null);
            window.dispatchEvent(new Event(type));

            target.value = '14:30';
            await nextTick();

            expect(scrollToTrip).not.toHaveBeenCalled();
        },
    );

    it('leaves the view alone when a trip has the focus, but not when a button of the toolbar has it', async () => {
        const onTrip = openDay(null);
        onTrip.wrapper.get('h2').element.focus();
        onTrip.target.value = '14:30';
        await nextTick();
        expect(onTrip.scrollToTrip).not.toHaveBeenCalled();

        const onToolbar = openDay(null);
        onToolbar.wrapper.get('button').element.focus();
        onToolbar.target.value = '14:30';
        await nextTick();
        expect(onToolbar.scrollToTrip).toHaveBeenCalledOnce();
    });

    it('scrolls again when another day opens, even after a click', async () => {
        const { day, target, scrollToTrip } = openDay('14:30');
        window.dispatchEvent(new Event('pointerdown'));

        day.value = 'tomorrow';
        target.value = '09:00';
        await nextTick();

        expect(scrollToTrip.mock.calls).toEqual([['14:30'], ['09:00']]);
    });
});
