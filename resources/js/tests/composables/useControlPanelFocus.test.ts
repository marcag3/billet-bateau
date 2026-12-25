import { afterEach, describe, expect, it } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { defineComponent, ref, useTemplateRef } from 'vue';
import { useControlPanelFocus } from '../../composables/useControlPanelFocus';

enableAutoUnmount(afterEach);

type Line = { id: string; canBoard: boolean };

/** Three trips with the same structure as the cards of the control panel. */
const Panel = defineComponent({
    setup() {
        const lines = ref<Line[]>([
            { id: 'ada', canBoard: true },
            { id: 'bob', canBoard: true },
        ]);
        const trips = ref(['t0', 't1', 't2']);
        const isLocked = ref(false);
        const root = useTemplateRef<HTMLElement>('root');
        const { restoreAfterDialog } = useControlPanelFocus(() => root.value, [lines, trips]);

        return { lines, trips, isLocked, restoreAfterDialog };
    },
    template: `
        <div ref="root">
            <p v-if="trips.length === 0" id="empty" tabindex="-1" data-focus-anchor />
            <button v-for="trip in trips" :key="trip" :id="'bar-' + trip" :data-trip-section="'trip-' + trip" />
            <section v-for="trip in trips" :key="trip" :id="'trip-' + trip">
                <h2 :id="trip" tabindex="-1" data-focus-anchor />
                <div v-if="trip === 't1'" class="q-list">
                    <div v-for="line in lines" :key="line.id">
                        <button :id="line.id" data-focus-anchor />
                        <button v-if="line.canBoard" :id="'board-' + line.id" />
                    </div>
                </div>
                <button :id="'cancel-' + trip" :disabled="isLocked" />
            </section>
        </div>
    `,
});

function mountPanel() {
    const wrapper = mount(Panel, { attachTo: document.body });
    const focus = (id: string) => wrapper.get<HTMLElement>(`#${id}`).element.focus();

    return { panel: wrapper.vm, focus };
}

describe('useControlPanelFocus', () => {
    it('goes to the name of the guest once their check-in button is gone', async () => {
        const { panel, focus } = mountPanel();
        focus('board-bob');

        panel.lines = [
            { id: 'bob', canBoard: false },
            { id: 'ada', canBoard: true },
        ];
        await flushPromises();

        expect(document.activeElement?.id).toBe('bob');
    });

    it('stays on the same button when a sync moves its line', async () => {
        const { panel, focus } = mountPanel();
        focus('board-bob');

        panel.lines = [...panel.lines].reverse();
        await flushPromises();

        expect(document.activeElement?.id).toBe('board-bob');
    });

    it('goes to the line before when the line is gone, then to the title of the trip', async () => {
        const { panel, focus } = mountPanel();
        focus('board-bob');

        panel.lines = [{ id: 'ada', canBoard: true }];
        await flushPromises();
        expect(document.activeElement?.id).toBe('ada');

        panel.lines = [];
        await flushPromises();
        expect(document.activeElement?.id).toBe('t1');
    });

    it('goes to the next trip, else to the one before, then to the message of an empty day, when the trip is gone', async () => {
        const { panel, focus } = mountPanel();
        focus('cancel-t1');

        panel.trips = ['t0', 't2'];
        await flushPromises();
        expect(document.activeElement?.id).toBe('t2');

        panel.trips = ['t0'];
        await flushPromises();
        expect(document.activeElement?.id).toBe('t0');

        panel.trips = [];
        await flushPromises();
        expect(document.activeElement?.id).toBe('empty');
    });

    it('goes to the next trip when the trip of a focused button of the bar is gone', async () => {
        const { panel, focus } = mountPanel();
        focus('bar-t1');

        panel.trips = ['t0', 't2'];
        await flushPromises();

        expect(document.activeElement?.id).toBe('t2');
    });

    it('does not take the focus when nobody had it on the panel', async () => {
        const { panel, focus } = mountPanel();
        focus('board-bob');
        (document.activeElement as HTMLElement).blur();

        panel.lines = [];
        await flushPromises();

        expect(document.activeElement).toBe(document.body);
    });

    it('waits for the dialog to close when its button goes away behind it', async () => {
        const { panel, focus } = mountPanel();
        const dialog = document.body.appendChild(document.createElement('input'));
        focus('board-bob');
        panel.lines = [...panel.lines];
        await flushPromises();
        dialog.focus();

        panel.lines = [{ id: 'bob', canBoard: false }];
        await flushPromises();
        expect(document.activeElement).toBe(dialog);

        dialog.remove();
        await panel.restoreAfterDialog();
        expect(document.activeElement?.id).toBe('bob');
    });

    it('goes to the title of the trip after a dialog that left its button disabled', async () => {
        const { panel, focus } = mountPanel();
        focus('cancel-t1');
        panel.lines = [...panel.lines];
        await flushPromises();
        (document.activeElement as HTMLElement).blur();

        panel.isLocked = true;
        await flushPromises();
        await panel.restoreAfterDialog();

        expect(document.activeElement?.id).toBe('t1');
    });
});
