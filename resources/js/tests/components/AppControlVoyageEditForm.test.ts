import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QSelect, Quasar } from 'quasar';
import { ref, shallowRef } from 'vue';
import AppControlPanelTripCard from '../../components/control-panel/AppControlPanelTripCard.vue';
import AppControlVoyageEditForm from '../../components/control-panel/AppControlVoyageEditForm.vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({
    context: {} as Record<string, unknown>,
    programTimezone: { value: '' },
    updateVoyage: vi.fn(),
    removePassenger: vi.fn(),
    confirm: vi.fn(),
}));

vi.mock('vue-i18n', () => ({
    useI18n: () => ({ locale: { value: 'fr-CA' }, t: (key: string, named?: { name?: string }) => [key, named?.name].join(' ').trim() }),
}));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ notify: vi.fn() }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => mocks.context,
}));
vi.mock('../../composables/useProgramTripSelectOptions', () => ({
    useProgramTripSelectOptions: () => ({
        tripOptions: ref([]),
        tripRows: ref([]),
        programTimezone: mocks.programTimezone,
    }),
}));
vi.mock('../../composables/useControlVoyageAdminOps', () => ({
    useControlVoyageAdminOps: () => ({ updateVoyage: mocks.updateVoyage, removePassenger: mocks.removePassenger }),
}));
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: mocks.confirm }),
}));

function collectionOf(rows: Record<string, unknown>[]) {
    return shallowRef(localCollection(rows));
}

async function mountForm(times: Record<string, Date | string | null>, passengers: Record<string, unknown>[] = []) {
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections: {
            voyages: collectionOf([
                {
                    id: 'voyage-1',
                    program_id: 'program-1',
                    trip_id: 'trip-1',
                    water_route_id: 'route-1',
                    status: 'underway',
                    scheduled_departure_at: null,
                    started_at: null,
                    arrived_at: null,
                    ...times,
                },
            ]),
            voyage_boat: collectionOf([]),
            voyage_guide: collectionOf([]),
            passengers: collectionOf(passengers),
            water_routes: collectionOf([]),
            boats: collectionOf([]),
            guides: collectionOf([]),
        },
    };
    const form = mount(AppControlVoyageEditForm, {
        props: { voyageId: 'voyage-1' },
        global: { plugins: [Quasar] },
    });
    await flushPromises();
    return form;
}

function timeInputs(form: VueWrapper) {
    const [scheduled, started, arrived] = form.findAll<HTMLInputElement>(
        'input[type="datetime-local"]',
    );
    return { scheduled, started, arrived };
}

async function save(form: VueWrapper) {
    await form.find('form').trigger('submit');
    await vi.waitFor(() => expect(mocks.updateVoyage).toHaveBeenCalledOnce());
    return mocks.updateVoyage.mock.calls[0][1];
}

function departureTimeOnPanel(iso: string): string {
    const card = {
        trip: { id: 'trip-1', scheduled_departure_at: new Date(iso), capacity: 2 },
        voyage: null,
        passengers: [],
        bookedCount: 0,
        activeBookedCount: 0,
        pendingBookingGroups: [],
        activePendingBookingGroups: [],
        releasedBookingGroups: [],
        ticketTypeIdsByTicketId: {},
        initialBoatIds: [],
        initialGuideIds: [],
    } as unknown as ControlPanelTripCardModel;
    return mount(AppControlPanelTripCard, {
        props: {
            card,
            names: { name: '', departure: '' },
            programTimezone: mocks.programTimezone.value,
            nowMs: 0,
        },
        global: { plugins: [Quasar] },
    })
        .find('.text-h6 [aria-hidden]')
        .text();
}

enableAutoUnmount(afterEach);

describe('AppControlVoyageEditForm on a device in Tokyo', () => {
    beforeEach(() => {
        vi.stubEnv('TZ', 'Asia/Tokyo');
        vi.clearAllMocks();
        mocks.programTimezone = ref('America/Toronto');
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('shows the times of the program and says which timezone they use', async () => {
        const form = await mountForm({
            scheduled_departure_at: new Date('2026-06-15T18:00:00.000Z'),
            started_at: new Date('2026-06-16T04:00:00.000Z'),
        });
        const { scheduled, started, arrived } = timeInputs(form);

        expect(scheduled.element.value).toBe('2026-06-15T14:00');
        expect(started.element.value).toBe('2026-06-16T00:00');
        expect(arrived.element.value).toBe('');
        expect(form.text()).toContain('programsControl.timezoneNotice');
    });

    it('converts the times again once the program is loaded', async () => {
        const form = await mountForm({
            scheduled_departure_at: new Date('2026-06-15T18:00:00.000Z'),
        });

        mocks.programTimezone.value = 'America/Vancouver';
        await flushPromises();

        expect(timeInputs(form).scheduled.element.value).toBe('2026-06-15T11:00');
    });

    it('saves a typed time that the panel shows unchanged', async () => {
        const form = await mountForm({
            scheduled_departure_at: new Date('2026-06-15T18:00:00.000Z'),
        });

        await timeInputs(form).scheduled.setValue('2026-06-15T09:45');
        const saved = await save(form);

        expect(saved.scheduledDepartureAt).toBe('2026-06-15T13:45:00.000Z');
        expect(departureTimeOnPanel(saved.scheduledDepartureAt)).toBe('09 h 45');
    });

    it('leaves every time that was not edited as it is stored', async () => {
        const form = await mountForm({
            scheduled_departure_at: new Date('2026-11-01T06:30:00.000Z'), // The second 1:30 that night.
            started_at: new Date('2026-11-01T06:31:42.123Z'),
            arrived_at: new Date('2026-11-01T07:10:05.000Z'),
        });

        await timeInputs(form).arrived.setValue('');
        const saved = await save(form);

        expect(saved.scheduledDepartureAt).toBeUndefined();
        expect(saved.startedAt).toBeUndefined();
        expect(saved.arrivedAt).toBeNull();
    });

    it('has nothing left to lose once the boats are saved, which leaves the voyage as it is', async () => {
        const form = await mountForm({});
        const boats = form
            .findAllComponents(QSelect)
            .find((select) => select.props('label') === 'programsControl.selectBoats');
        boats?.vm.$emit('update:modelValue', ['boat-1']);
        await flushPromises();
        expect(form.vm.hasChanges).toBe(true);

        await save(form);

        await vi.waitFor(() => expect(form.vm.hasChanges).toBe(false));
    });
});

it('names the passenger to take off the manifest', async () => {
    mocks.programTimezone = ref('America/Toronto');
    const form = await mountForm({}, [{ id: 'passenger-1', voyage_id: 'voyage-1', name: 'Julie Roy', booking_id: null }]);

    await form.get('button[aria-label="programsControl.removePassenger"]').trigger('click');
    const [{ message, isDestructive, onOk }] = mocks.confirm.mock.lastCall ?? [];

    expect(message).toBe('programsControl.removePassengerConfirm Julie Roy');
    expect(isDestructive).toBe(true);
    onOk();
    expect(mocks.removePassenger).toHaveBeenCalledWith('passenger-1');
});

it.each([
    { status: 'ready', offersDeletion: true, offersRestoring: false },
    { status: 'cancelled', offersDeletion: false, offersRestoring: true },
])('offers to delete or to restore a voyage: $status', async ({ status, offersDeletion, offersRestoring }) => {
    mocks.programTimezone = ref('America/Toronto');
    const form = await mountForm({ status });

    expect(form.text().includes('common.delete')).toBe(offersDeletion);
    expect(form.text().includes('programsControl.uncancelTrip')).toBe(offersRestoring);
});
