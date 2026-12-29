import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import lang from 'quasar/lang/en-US';
import {
    map as createdMap,
    resetLeafletTestHarness,
    simulateLeafletMapClick,
    simulateLeafletMapMove,
} from '../../tests/mocks/leaflet';

vi.mock('vue-i18n', () => ({
    useI18n: () => ({
        t: (key: string, count?: number) =>
            ({
                'waterRoutesList.traceUndo': 'Undo',
                'waterRoutesList.traceClear': 'Clear',
                'waterRoutesList.traceKeys': 'Enter adds a point',
                'waterRoutesList.tracePoints': `${count} points`,
            })[key] ?? key,
    }),
}));

const { resolveUserCoordinates } = vi.hoisted(() => ({
    resolveUserCoordinates: vi.fn<() => Promise<{ lat: number; lng: number } | null>>(),
}));
vi.mock('../../composables/useUserGeolocation', () => ({
    useUserGeolocation: () => ({ resolveUserCoordinates }),
}));

import { dropFocusOfDisabled } from '../../tests/mocks/browser-focus';
import { keepFocus } from '../../utilities/focus-keeper';
import AppPolylineTraceField from '../../components/molecules/AppPolylineTraceField.vue';

describe('AppPolylineTraceField', () => {
    let wrapper: VueWrapper<InstanceType<typeof AppPolylineTraceField>> | null = null;
    let attachEl: HTMLElement | null = null;

    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        attachEl?.remove();
        attachEl = null;
        resetLeafletTestHarness();
        vi.restoreAllMocks();
    });

    beforeEach(() => {
        resetLeafletTestHarness();
        resolveUserCoordinates.mockResolvedValue(null);
    });

    function mountField(props?: {
        modelValue?: string;
        disable?: boolean;
        error?: boolean;
        errorMessage?: string;
    }) {
        attachEl = document.createElement('div');
        document.body.appendChild(attachEl);
        wrapper = mount(AppPolylineTraceField, {
            props: {
                modelValue: '',
                label: 'Trace',
                hint: 'Hint',
                ...props,
            },
            attachTo: attachEl,
            global: {
                plugins: [[Quasar, { lang }]],
            },
        });
        return wrapper;
    }

    const traceMap = () => wrapper!.get<HTMLElement>('[data-testid="polyline-trace-map"]');

    /** What a screen reader says after the name of the map. */
    const description = () =>
        traceMap()
            .attributes('aria-describedby')!
            .split(' ')
            .map((id) => document.getElementById(id)?.textContent?.trim())
            .join(' ');

    function points(): number[][] {
        const last = wrapper!.emitted<[string]>('update:modelValue')?.at(-1)?.[0] ?? '';
        return last === '' ? [] : JSON.parse(last).coordinates;
    }

    const isMarkHidden = () =>
        wrapper!.get<HTMLElement>('[data-testid="polyline-trace-center"]').element.style.display === 'none';

    /** Gives the focus to the map as a click on a button does, when the page then moves it there. */
    function focusMapWithoutKeyboard(): void {
        const { element } = traceMap();
        const matches = element.matches.bind(element);
        vi.spyOn(element, 'matches').mockImplementation((selector) => selector !== ':focus-visible' && matches(selector));
        element.focus();
    }

    it('says its error on the map, which the keyboard can reach', async () => {
        mountField({ error: true, errorMessage: 'Two points at least' });

        const map = wrapper!.get('[aria-invalid="true"]');
        (map.element as HTMLElement).focus();
        expect(document.activeElement).toBe(map.element);
        expect(map.attributes('aria-label')).toBe('Trace');
        expect(description()).toBe('Two points at least Enter adds a point');

        await wrapper!.setProps({ error: false, errorMessage: '' });
        expect(wrapper!.find('[aria-invalid]').exists()).toBe(false);
        expect(description()).toBe('Enter adds a point');
    });

    it('keeps the classes that Leaflet adds to the map, once a form that was sent enables it again', async () => {
        mountField();
        const map = wrapper!.get('[data-testid="polyline-trace-map"]');
        map.element.classList.add('leaflet-container');

        await wrapper!.setProps({ disable: true });
        await wrapper!.setProps({ disable: false });

        expect(map.classes()).toContain('leaflet-container');
    });

    it('emits a LineString after two map clicks', async () => {
        mountField();
        await flushPromises();
        simulateLeafletMapClick(-73.5, 45.5);
        simulateLeafletMapClick(-73.4, 45.6);
        await flushPromises();
        const emitted = wrapper!.emitted('update:modelValue') ?? [];
        expect(emitted.length).toBeGreaterThanOrEqual(2);
        const last = emitted[emitted.length - 1]?.[0] as string;
        expect(JSON.parse(last)).toEqual({
            type: 'LineString',
            coordinates: [
                [-73.5, 45.5],
                [-73.4, 45.6],
            ],
        });
    });

    it('undo removes the last emitted coordinate', async () => {
        mountField();
        await flushPromises();
        simulateLeafletMapClick(-1, 2);
        simulateLeafletMapClick(-3, 4);
        simulateLeafletMapClick(-5, 6);
        await flushPromises();
        await wrapper!.find('[data-testid="polyline-trace-undo"]').trigger('click');
        await flushPromises();
        const emitted = wrapper!.emitted('update:modelValue') ?? [];
        const last = emitted[emitted.length - 1]?.[0] as string;
        expect(JSON.parse(last)).toEqual({
            type: 'LineString',
            coordinates: [
                [-1, 2],
                [-3, 4],
            ],
        });
    });

    it('clear resets the trace', async () => {
        mountField();
        await flushPromises();
        simulateLeafletMapClick(-10, 20);
        simulateLeafletMapClick(-11, 21);
        await flushPromises();
        await wrapper!.find('[data-testid="polyline-trace-clear"]').trigger('click');
        await flushPromises();
        const emitted = wrapper!.emitted('update:modelValue') ?? [];
        const last = emitted[emitted.length - 1]?.[0] as string;
        expect(last).toBe('');
    });

    describe('with the keyboard', () => {
        it('adds a point at the center of the map with Enter, each time it has moved', async () => {
            mountField();
            traceMap().element.focus();

            simulateLeafletMapMove(-73.5, 45.5);
            await traceMap().trigger('keydown', { key: 'Enter' });
            simulateLeafletMapMove(-73.4, 45.6);
            await traceMap().trigger('keydown', { key: 'Enter' });

            expect(points()).toEqual([[-73.5, 45.5], [-73.4, 45.6]]);
        });

        it('adds one point for a key held down, or pressed again at the same place', async () => {
            mountField();
            traceMap().element.focus();
            simulateLeafletMapMove(-73.5, 45.5);

            await traceMap().trigger('keydown', { key: 'Enter' });
            await traceMap().trigger('keydown', { key: 'Enter' });
            simulateLeafletMapMove(-73.4, 45.6);
            await traceMap().trigger('keydown', { key: 'Enter', repeat: true });

            expect(points()).toEqual([[-73.5, 45.5]]);
        });

        it('leaves Enter to the buttons and the links of the map', async () => {
            mountField();
            const zoomIn = document.createElement('a');
            traceMap().element.append(zoomIn);
            const press = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

            zoomIn.dispatchEvent(press);

            expect(press.defaultPrevented).toBe(false);
            expect(points()).toEqual([]);
        });

        it('adds no point while the form is saved', async () => {
            mountField({ disable: true });
            traceMap().element.focus();

            await traceMap().trigger('keydown', { key: 'Enter' });

            expect(points()).toEqual([]);
        });

        it('hides the mark of the center from someone who clicks, whose Enter only shows it', async () => {
            mountField();
            expect(isMarkHidden()).toBe(true);
            traceMap().element.focus();
            await flushPromises();
            expect(isMarkHidden()).toBe(false);

            await traceMap().trigger('mousedown');
            expect(isMarkHidden()).toBe(true);

            await traceMap().trigger('keydown', { key: 'Enter' });
            expect(isMarkHidden()).toBe(false);
            expect(points()).toEqual([]);
        });

        it('hides the mark from someone who clicks on the map after they used Tab elsewhere', async () => {
            mountField();
            // As Leaflet does. The browser takes this focus for one of the keyboard.
            traceMap().element.addEventListener('mousedown', () => traceMap().element.focus());

            await traceMap().trigger('mousedown');

            expect(isMarkHidden()).toBe(true);
        });

        it('only shows the mark at the first Enter of someone whom a click on a button brought to the map', async () => {
            mountField();
            focusMapWithoutKeyboard();

            await traceMap().trigger('keydown', { key: 'Enter' });
            expect(points()).toEqual([]);
            expect(isMarkHidden()).toBe(false);

            await traceMap().trigger('keydown', { key: 'Enter' });
            expect(points()).toHaveLength(1);
        });

        it('shows the mark to someone who comes back with Tab after a click, until they leave', async () => {
            mountField();
            traceMap().element.focus();
            await traceMap().trigger('mousedown');

            traceMap().element.blur();
            traceMap().element.focus();
            await flushPromises();
            expect(isMarkHidden()).toBe(false);

            traceMap().element.blur();
            await flushPromises();
            expect(isMarkHidden()).toBe(true);
        });

        it('says how many points there are after each change, and nothing before', async () => {
            mountField({ modelValue: '{"type":"LineString","coordinates":[[1,2],[3,4]]}' });
            const status = wrapper!.get('[role="status"]');
            expect(status.text()).toBe('');
            traceMap().element.focus();

            await traceMap().trigger('keydown', { key: 'Enter' });
            expect(status.text()).toBe('3 points');
            await wrapper!.get('[data-testid="polyline-trace-undo"]').trigger('click');
            expect(status.text()).toBe('2 points');
            await wrapper!.get('[data-testid="polyline-trace-clear"]').trigger('click');
            expect(status.text()).toBe('0 points');
        });

        it('says the same number again when the trace changed elsewhere in between', async () => {
            const line = (count: number) =>
                JSON.stringify({ type: 'LineString', coordinates: Array.from({ length: count }, (_, i) => [i, i]) });
            mountField({ modelValue: line(3) });
            await flushPromises();
            const status = wrapper!.get('[role="status"]');
            const undo = wrapper!.get('[data-testid="polyline-trace-undo"]');
            await undo.trigger('click');
            await wrapper!.setProps({ modelValue: line(2) });
            expect(status.text()).toBe('2 points');

            await wrapper!.setProps({ modelValue: line(3) });
            expect(status.text()).toBe('');
            await undo.trigger('click');
            expect(status.text()).toBe('2 points');
        });

        it('gives the focus to the name of the field once the last point is gone, where a second Enter adds nothing', async () => {
            dropFocusOfDisabled();
            const stopKeeping = keepFocus();
            mountField();
            traceMap().element.focus();
            await traceMap().trigger('keydown', { key: 'Enter' });
            const undo = wrapper!.get<HTMLElement>('[data-testid="polyline-trace-undo"]');
            undo.element.focus();

            await undo.trigger('click');

            await vi.waitFor(() => expect(document.activeElement?.textContent?.trim()).toBe('Trace'));
            stopKeeping();
        });
    });

    describe('when the position of the device comes late', () => {
        async function receivePosition(before: () => unknown, modelValue = '') {
            let answer = (_: { lat: number; lng: number }): void => {};
            resolveUserCoordinates.mockReturnValue(new Promise((resolve) => (answer = resolve)));
            mountField({ modelValue });
            const { setView } = createdMap.mock.results.at(-1)!.value;
            setView.mockClear();
            await before();
            answer({ lat: 46.8, lng: -71.2 });
            await flushPromises();
            return setView;
        }

        it('goes there while nobody has touched the map', async () => {
            expect(await receivePosition(() => {})).toHaveBeenCalledOnce();
        });

        it('still goes there after a zoom, such as a wheel that turned over the map', async () => {
            const zoom = () => simulateLeafletMapMove(-73.5, 45.5, ['zoomstart', 'movestart']);

            expect(await receivePosition(zoom)).toHaveBeenCalledOnce();
        });

        it('stays where the person has dragged the map', async () => {
            const drag = () => simulateLeafletMapMove(-73.5, 45.5, ['movestart', 'dragstart']);

            expect(await receivePosition(drag)).not.toHaveBeenCalled();
        });

        it('stays where the person has moved the map with an arrow', async () => {
            const setView = await receivePosition(() => traceMap().trigger('keydown', { key: 'ArrowRight' }));

            expect(setView).not.toHaveBeenCalled();
        });

        it('stays on the trace of the route, even before the map has moved to it', async () => {
            const setView = await receivePosition(() => {}, '{"type":"LineString","coordinates":[[1,2],[3,4]]}');

            expect(setView).not.toHaveBeenCalled();
        });

        it('stays where the person has drawn, even once the point is undone', async () => {
            const setView = await receivePosition(async () => {
                traceMap().element.focus();
                await traceMap().trigger('keydown', { key: 'Enter' });
                await wrapper!.get('[data-testid="polyline-trace-undo"]').trigger('click');
            });

            expect(setView).not.toHaveBeenCalled();
        });
    });
});
