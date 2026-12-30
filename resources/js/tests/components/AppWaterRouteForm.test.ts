import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { useLiveQuery } from '@tanstack/vue-db';
import { configure } from 'vee-validate';
import { Quasar } from 'quasar';
import { quasarOptions } from '../../quasar.options';
import lang from 'quasar/lang/en-US';
import { hasChanges } from '../mocks/form-changes';
import { powerSyncContext } from '../mocks/powersync-context';

const { notifyError } = vi.hoisted(() => ({
    notifyError: vi.fn(),
}));

const tMap = vi.hoisted(
    () =>
        ({
            'boatsList.nameRequired': 'Name is required',
            'waterRoutesList.name': 'Name',
            'waterRoutesList.duration': 'Duration',
            'waterRoutesList.durationHint': '',
            'waterRoutesList.preparation': 'Preparation',
            'waterRoutesList.timeOnWater': 'On the water',
            'waterRoutesList.traceOptional': 'Trace',
            'waterRoutesList.traceHint': '',
            'waterRoutesList.traceUndo': 'Undo',
            'waterRoutesList.traceClear': 'Clear',
            'waterRoutesList.create': 'Create',
            'waterRoutesList.errorGeneric': 'Error',
            'waterRoutesList.traceTooShort': 'One more point',
            'common.dismiss': 'Dismiss',
        }) as Record<string, string>,
);

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({
        t: (key: string, named: Record<string, unknown> = {}) =>
            [tMap[key] ?? key, ...Object.values(named)].join(' '),
    }),
}));

const mockCollectionRef = ref<{
    insert: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
} | null>(null);

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({
        collections: {
            water_routes: mockCollectionRef,
        },
    }),
}));

vi.mock('@tanstack/vue-db', () => ({
    useLiveQuery: vi.fn(() => ({ data: ref([]), status: ref('ready') })),
}));

vi.mock('../../composables/useNotifyErrorFromCatch', () => ({
    useNotifyErrorFromCatch: () => ({ notifyError }),
}));

vi.mock('ulid', () => ({
    ulid: () => 'test-water-route-ulid',
}));

import AppWaterRouteForm from '../../components/molecules/AppWaterRouteForm.vue';
import AppPolylineTraceField from '../../components/molecules/AppPolylineTraceField.vue';

const TRACE =
    '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.5540,45.5080]]}';

describe('AppWaterRouteForm', () => {
    let wrapper: VueWrapper<InstanceType<typeof AppWaterRouteForm>> | null = null;
    let attachEl: HTMLElement | null = null;

    function resetVeeValidateConfig(): void {
        configure({
            validateOnBlur: true,
            validateOnChange: false,
            validateOnInput: false,
            validateOnModelUpdate: true,
        });
    }

    afterEach(() => {
        if (wrapper) {
            const qForm = wrapper.findComponent({ name: 'QForm' });
            if (qForm.exists()) {
                (qForm.vm as { resetValidation?: () => void }).resetValidation?.();
            }
            wrapper.unmount();
        }
        wrapper = null;
        attachEl?.remove();
        attachEl = null;
    });

    beforeEach(() => {
        resetVeeValidateConfig();
        vi.clearAllMocks();
        mockCollectionRef.value = {
            insert: vi.fn().mockReturnValue({
                isPersisted: { promise: Promise.resolve() },
            }),
            update: vi.fn(),
        };
    });

    function mountForm(props: { programId: string; waterRouteId: string | null }) {
        attachEl = document.createElement('div');
        document.body.appendChild(attachEl);
        wrapper = mount(AppWaterRouteForm, {
            props,
            attachTo: attachEl,
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
            },
        });
        return wrapper;
    }

    async function submitViaQForm(): Promise<void> {
        const qForm = wrapper!.findComponent({ name: 'QForm' });
        const vm = qForm.vm as { submit?: (evt?: Event) => void };
        const evt = new Event('submit', { cancelable: true, bubbles: true });
        await vm.submit?.(evt);
        await flushPromises();
        await vi.waitFor(() => {
            expect(mockCollectionRef.value?.insert).toHaveBeenCalled();
        });
    }

    it('saves no trace for a new route when nobody drew one', async () => {
        mountForm({ programId: 'p1', waterRouteId: null });
        await flushPromises();
        const nameInput = wrapper!.find('input[type="text"]');
        await nameInput.setValue('Harbour loop');
        await flushPromises();
        await submitViaQForm();
        expect(mockCollectionRef.value?.insert).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'test-water-route-ulid',
                program_id: 'p1',
                name: 'Harbour loop',
                trace: null,
                duration_minutes: 60,
                preparation_minutes: 15,
            }),
        );
        await vi.waitFor(() => expect(wrapper!.emitted('success')).toHaveLength(1));
        expect(wrapper!.emitted('success')?.[0]).toEqual([
            { id: 'test-water-route-ulid', mode: 'create' },
        ]);
        expect(notifyError).not.toHaveBeenCalled();
    });

    it('persists traced LineString from the polyline field', async () => {
        mountForm({ programId: 'p1', waterRouteId: null });
        await flushPromises();
        const nameInput = wrapper!.find('input[type="text"]');
        await nameInput.setValue('River run');
        const traceField = wrapper!.findComponent(AppPolylineTraceField);
        await traceField.vm.$emit(
            'update:modelValue',
            '{"type":"LineString","coordinates":[[1,2],[3,4]]}',
        );
        await flushPromises();
        await submitViaQForm();
        expect(mockCollectionRef.value?.insert).toHaveBeenCalledWith(
            expect.objectContaining({
                trace: '{"type":"LineString","coordinates":[[1,2],[3,4]]}',
            }),
        );
    });

    async function openRoute(row: Record<string, unknown>): Promise<void> {
        vi.mocked(useLiveQuery).mockReturnValueOnce({
            data: ref([{ id: 'route-1', name: 'Loop', trace: TRACE, ...row }]),
            status: ref('ready'),
        } as never);
        mountForm({ programId: 'p1', waterRouteId: 'route-1' });
        await flushPromises();
    }

    const submitButton = () => wrapper!.get('button[type="submit"]');

    it('says on the map what to do with the only point left of an existing route', async () => {
        await openRoute({ duration_minutes: 60, preparation_minutes: 15 });

        await wrapper!.get('[data-testid="polyline-trace-undo"]').trigger('click');
        await submitButton().trigger('click');

        const map = wrapper!.get('[data-testid="polyline-trace-map"]');
        await vi.waitFor(() => expect(document.activeElement).toBe(map.element));
        expect(document.getElementById(map.attributes('aria-describedby')!.split(' ')[0])?.textContent).toContain('One more point');
        expect(mockCollectionRef.value?.update).not.toHaveBeenCalled();
    });

    /** What the form writes on the row. */
    async function save(): Promise<Record<string, unknown>> {
        await (wrapper!.findComponent({ name: 'QForm' }).vm as unknown as { submit: () => void }).submit();
        await vi.waitFor(() => expect(mockCollectionRef.value?.update).toHaveBeenCalled());
        const draft = {};
        mockCollectionRef.value?.update.mock.calls[0][1](draft);
        return draft;
    }

    it('empties the trace of an existing route', async () => {
        await openRoute({ duration_minutes: 60, preparation_minutes: 15 });

        await wrapper!.get('[data-testid="polyline-trace-clear"]').trigger('click');

        expect(hasChanges(wrapper!)).toBe(true);
        expect(await save()).toMatchObject({ trace: null });
    });

    it('takes a trace drawn then erased on a route without one for no change', async () => {
        await openRoute({ duration_minutes: 60, preparation_minutes: 15, trace: null });
        expect(hasChanges(wrapper!)).toBe(false);

        wrapper!.findComponent(AppPolylineTraceField).vm.$emit('update:modelValue', TRACE);
        await flushPromises();
        expect(hasChanges(wrapper!)).toBe(true);

        await wrapper!.get('[data-testid="polyline-trace-clear"]').trigger('click');
        expect(hasChanges(wrapper!)).toBe(false);
        expect(await save()).toMatchObject({ trace: null });
    });

    describe('preparation time', () => {
        const input = (label: string) => wrapper!.get<HTMLInputElement>(`input[aria-label="${label}"]`);

        /** The error of a field shows once the focus leaves it. */
        async function typeAndLeave(label: string, value: string): Promise<void> {
            input(label).element.focus();
            await input(label).setValue(value);
            input(label).element.blur();
        }

        it('shows the time left on the water while it is typed', async () => {
            mountForm({ programId: 'p1', waterRouteId: null });
            await flushPromises();
            expect(wrapper!.text()).toContain('On the water publicBooking.waterRouteDurationMinutes 45');

            await input('Duration').setValue('50');
            await input('Preparation').setValue('20');
            await flushPromises();
            expect(wrapper!.text()).toContain('On the water publicBooking.waterRouteDurationMinutes 30');
        });

        it.each(['60', '-1', '7,5', ''])('refuses « %s » out of 60 minutes', async (preparation) => {
            await openRoute({ duration_minutes: 60, preparation_minutes: 15 });

            await typeAndLeave('Preparation', preparation);

            await vi.waitFor(() => expect(wrapper!.text()).toContain('waterRoutesList.preparationInvalid'));
            expect(wrapper!.text()).not.toContain('On the water');

            await submitButton().trigger('click');
            await vi.waitFor(() => expect(document.activeElement).toBe(input('Preparation').element));
            expect(mockCollectionRef.value?.update).not.toHaveBeenCalled();
        });

        it('points at the preparation time when the total becomes too short', async () => {
            await openRoute({ duration_minutes: 60, preparation_minutes: 15 });

            await typeAndLeave('Duration', '15');

            await vi.waitFor(() => expect(wrapper!.text()).toContain('waterRoutesList.preparationInvalid'));
        });

        it('saves the preparation time of an existing route', async () => {
            await openRoute({ duration_minutes: 60, preparation_minutes: 20 });
            expect(input('Preparation').element.value).toBe('20');

            await input('Preparation').setValue('0');
            await flushPromises();

            expect(await save()).toMatchObject({ duration_minutes: 60, preparation_minutes: 0 });
        });

        it('leaves out the preparation time that this device has not received', async () => {
            await openRoute({ duration_minutes: 10, preparation_minutes: null });
            expect(input('Preparation').element.value).toBe('0');

            expect(await save()).not.toHaveProperty('preparation_minutes');
        });
    });
});
