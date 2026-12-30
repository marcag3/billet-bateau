import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { QSelect, Quasar } from 'quasar';
import { ref, shallowRef } from 'vue';
import AppControlPanelTripCard from '../../components/control-panel/AppControlPanelTripCard.vue';
import { failedLists } from '../../powersync/failed-lists';
import AppControlVoyageEditForm from '../../components/control-panel/AppControlVoyageEditForm.vue';
import AppCardSection from '../../components/ui/AppCardSection.vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { readyCollection, writeLocally } from '../../powersync/local-writes';
import { button, question } from '../mocks/dialogs';
import { saveAction } from '../mocks/in-memory-transactor';
import { hasChanges } from '../mocks/form-changes';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { cardSeats } from '../mocks/card-seats';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({
    context: {} as Record<string, unknown>,
    programTimezone: { value: '' },
    tripRows: [] as Record<string, unknown>[],
    updateVoyage: vi.fn(async (..._args: unknown[]) => ({ value: undefined, actionIds: [] })),
    remove: vi.fn(),
    startDeparture: vi.fn(),
    confirm: vi.fn(),
    notify: vi.fn(),
}));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'fr-CA' }, t: (key: string, named?: { name?: string }) => [key, named?.name].join(' ').trim() }),
}));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ notify: mocks.notify }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));
vi.mock('../../composables/useProgramTripSelectOptions', () => ({
    useProgramTripSelectOptions: () => ({
        tripOptions: ref([{ value: 'trip-1', label: 'Rabaska' }]),
        tripRows: ref(mocks.tripRows),
        programTimezone: mocks.programTimezone,
    }),
}));
vi.mock('../../composables/useControlVoyageAdminOps', () => ({
    useControlVoyageAdminOps: () => ({
        updateVoyage: mocks.updateVoyage,
        startDeparture: mocks.startDeparture,
    }),
}));
vi.mock('../../composables/useManifest', () => ({
    useManifest: () => ({ remove: mocks.remove }),
}));
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: mocks.confirm }),
}));

function collectionOf(rows: Record<string, unknown>[]) {
    return shallowRef(localCollection(rows));
}

async function mountForm(
    times: Record<string, Date | string | null>,
    passengers: Record<string, unknown>[] = [],
    collections: Record<string, unknown> = {},
) {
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
            water_routes: collectionOf([{ id: 'route-1', program_id: 'program-1', name: 'Boucle' }]),
            boats: collectionOf(['boat-1', 'boat-2'].map((id) => ({ id, program_id: 'program-1', name: id }))),
            guides: collectionOf([{ id: 'guide-1', program_id: 'program-1', name: 'Marie' }]),
            trips: collectionOf([]),
            products: collectionOf([]),
            ...collections,
        },
    };
    const form = mount(AppControlVoyageEditForm, {
        attachTo: document.body,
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

const boatSelect = (form: VueWrapper) =>
    form.findAllComponents(QSelect).find((select) => select.props('label') === 'programsControl.selectBoats')!;

async function chooseBoats(form: VueWrapper, ids: string[]): Promise<void> {
    boatSelect(form).vm.$emit('update:modelValue', ids);
    await flushPromises();
}

async function save(form: VueWrapper) {
    await form.find('form').trigger('submit');
    await vi.waitFor(() => expect(mocks.updateVoyage).toHaveBeenCalledOnce());
    return mocks.updateVoyage.mock.calls[0][1] as Record<string, string>;
}

function departureTimeOnPanel(iso: string): string {
    const card = {
        trip: { id: 'trip-1', scheduled_departure_at: new Date(iso), capacity: 2 },
        voyage: null,
        peopleOnBoard: [],
        ...cardSeats({ capacity: 2 }),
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

    it('has changes only while a time is not the saved one', async () => {
        mocks.programTimezone = ref('America/Toronto');
        const form = await mountForm({ scheduled_departure_at: '2026-06-15T18:00:42.000Z' });
        expect(hasChanges(form)).toBe(false);

        for (const typed of ['2026-06-15T09:45', '']) {
            await timeInputs(form).scheduled.setValue(typed);
            expect(hasChanges(form)).toBe(true);
            await timeInputs(form).scheduled.setValue('2026-06-15T14:00');
            expect(hasChanges(form)).toBe(false);
        }
    });

    it('has nothing left to lose once the boats are saved, which leaves the voyage as it is', async () => {
        const voyageBoats = collectionOf([]);
        const form = await mountForm({}, [], { voyage_boat: voyageBoats });
        mocks.updateVoyage.mockImplementationOnce(async () => {
            voyageBoats.value.insert({ id: 'pivot-1', voyage_id: 'voyage-1', boat_id: 'boat-1' });
            return { value: undefined, actionIds: [] };
        });
        await chooseBoats(form, ['boat-1']);
        expect(hasChanges(form)).toBe(true);

        await save(form);

        await vi.waitFor(() => expect(hasChanges(form)).toBe(false));
    });
});

describe('AppControlVoyageEditForm when another device changes the voyage', () => {
    async function mountSynced() {
        mocks.programTimezone = ref('America/Toronto');
        const form = await mountForm({ status: 'ready', scheduled_departure_at: '2026-06-15T18:00:00.000Z' }, [], {
            voyage_boat: collectionOf([{ id: 'pivot-1', voyage_id: 'voyage-1', boat_id: 'boat-1' }]),
        });
        const collections = mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>;
        const sync = async (change: Record<string, unknown>): Promise<void> => {
            collections.voyages.value.update('voyage-1', (draft) => {
                Object.assign(draft, change);
            });
            await flushPromises();
        };
        await chooseBoats(form, ['boat-1', 'boat-2']);
        await timeInputs(form).scheduled.setValue('2026-06-15T09:45');

        return { form, sync, collections };
    }

    it('keeps the boats and the time that are not saved, and shows the departure', async () => {
        const { form, sync, collections } = await mountSynced();
        collections.voyage_guide.value.insert({ id: 'pivot-2', voyage_id: 'voyage-1', guide_id: 'guide-1' });
        await sync({ status: 'underway', started_at: '2026-06-15T18:05:00.000Z' });

        expect(boatSelect(form).props('modelValue')).toEqual(['boat-1', 'boat-2']);
        expect(timeInputs(form).scheduled.element.value).toBe('2026-06-15T09:45');
        expect(timeInputs(form).started.element.value).toBe('2026-06-15T14:05');

        mocks.updateVoyage.mockClear();
        const saved = await save(form);
        expect(saved.startedAt).toBeUndefined();
        expect(mocks.updateVoyage.mock.calls[0][2]).toEqual({ boatIds: ['boat-1', 'boat-2'] });
    });

    it('shows what is saved once the voyage is cancelled, and has nothing left to lose', async () => {
        const { form, sync } = await mountSynced();
        await sync({ status: 'cancelled' });

        expect(boatSelect(form).props('modelValue')).toEqual(['boat-1']);
        expect(timeInputs(form).scheduled.element.value).toBe('2026-06-15T14:00');
        expect(hasChanges(form)).toBe(false);
    });
});

describe('taking someone off the manifest', () => {
    const booked = { id: 'passenger-1', voyage_id: 'voyage-1', name: 'Julie Roy', booking_id: 'booking-1', booking_ticket_id: 'ticket-1' };
    const unbooked = { id: 'passenger-2', voyage_id: 'voyage-1', name: 'Eve Côté', booking_id: null };
    const BOOKED = 'programsControl.undoCheckInName Julie Roy';
    const UNBOOKED = 'programsControl.removePassengerName Eve Côté';
    const removals = (form: VueWrapper) =>
        form
            .findAll('button[aria-label]')
            .map((item) => item.attributes('aria-label'))
            .filter((label) => label === BOOKED || label === UNBOOKED);

    beforeEach(() => {
        mocks.programTimezone = ref('America/Toronto');
    });

    it.each([
        { label: BOOKED, passenger: booked, question: 'programsControl.undoCheckInConfirm Julie Roy' },
        { label: UNBOOKED, passenger: unbooked, question: 'programsControl.removePassengerConfirm Eve Côté' },
    ])('asks the right question first: $question', async ({ label, passenger, question }) => {
        const form = await mountForm({ status: 'ready' }, [booked, unbooked]);

        await form.get(`button[aria-label="${label}"]`).trigger('click');
        const [{ message, isDestructive, onOk }] = mocks.confirm.mock.lastCall ?? [];

        expect(message).toBe(question);
        expect(isDestructive).toBe(true);
        onOk();
        expect(mocks.remove).toHaveBeenLastCalledWith({ passenger: expect.objectContaining(passenger) });
    });

    it.each([
        { status: 'ready', offered: [BOOKED, UNBOOKED] },
        { status: 'underway', offered: [BOOKED] },
        { status: 'completed', offered: [] },
        { status: 'cancelled', offered: [] },
    ])('is offered as on the trip card: $status', async ({ status, offered }) => {
        const form = await mountForm({ status }, [booked, unbooked]);

        expect(removals(form)).toEqual(offered);
    });

    it('is offered once for a guest whom two devices boarded', async () => {
        const boardings = ['passenger-1', 'passenger-3'].map((id) => ({ ...booked, id, booking_ticket_id: 'ticket-1' }));
        const form = await mountForm({ status: 'ready' }, boardings);

        expect(removals(form)).toEqual([BOOKED]);
    });

    it('says that nobody is on board once the passengers are loaded, not before', async () => {
        const { collection, finish } = loadingCollection([]);
        const form = await mountForm({ status: 'ready' }, [], { passengers: shallowRef(collection) });
        expect(form.text()).not.toContain('programsControlAdmin.noPassengers');

        finish();
        await flushPromises();
        expect(form.text()).toContain('programsControlAdmin.noPassengers');
    });

    it('keeps the focus in the list when the row that has it goes away', async () => {
        const form = await mountForm({ status: 'ready' }, [unbooked]);
        form.get<HTMLElement>(`button[aria-label="${UNBOOKED}"]`).element.focus();

        const { passengers } = mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>;
        passengers.value.delete('passenger-2');
        await flushPromises();

        expect(document.activeElement?.textContent).toBe('programsControlAdmin.noPassengers');
    });
});

it.each([
    { status: 'ready', offersDeletion: true, offersRestoring: false },
    { status: 'cancelled', offersDeletion: false, offersRestoring: true },
])('offers to delete or to restore a voyage: $status', async ({ status, offersDeletion, offersRestoring }) => {
    mocks.programTimezone = ref('America/Toronto');
    mocks.tripRows = [{ id: 'trip-1', scheduled_departure_at: new Date().toISOString() }];
    const form = await mountForm({ status });
    mocks.tripRows = [];

    expect(form.text().includes('common.delete')).toBe(offersDeletion);
    expect(form.text().includes('programsControl.uncancelTrip')).toBe(offersRestoring);
});

describe('the button that saves the voyage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.programTimezone = ref('America/Toronto');
    });

    it('waits until staff remove a boat that is gone', async () => {
        const form = await mountForm({ status: 'underway' });
        await chooseBoats(form, ['boat-1', 'gone']);
        button('programsControlAdmin.saveVoyage').click();
        await vi.waitFor(() => expect(form.text()).toContain('common.choicesGone'));
        expect(mocks.updateVoyage).not.toHaveBeenCalled();

        await chooseBoats(form, ['boat-1']);
        await save(form);
        expect(mocks.updateVoyage.mock.calls[0][2]).toEqual({ boatIds: ['boat-1'] });
    });

    it('says nothing of a boat that is gone once the voyage is over', async () => {
        const form = await mountForm({ status: 'completed' }, [], {
            voyage_boat: collectionOf([{ id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'gone' }]),
        });
        await save(form);

        expect(boatSelect(form).text()).toContain('programsControl.boatNotFound');
        expect(form.text()).not.toContain('common.choicesGone');
    });

    it('saves the boat of a departure whose trip was deleted, without a trip', async () => {
        const form = await mountForm({ status: 'underway', trip_id: null });
        await chooseBoats(form, ['boat-1']);
        const saved = await save(form);

        expect(saved.tripId).toBeUndefined();
        expect(mocks.updateVoyage.mock.calls[0][2]).toEqual({ boatIds: ['boat-1'] });
    });

    it('takes back a trip chosen by mistake for a departure whose trip was deleted', async () => {
        const form = await mountForm({ status: 'underway', trip_id: null });
        const tripField = () => form.findAllComponents(QSelect).find((select) => select.props('label') === 'programsControlAdmin.trip')!;
        tripField().vm.$emit('update:modelValue', 'trip-1');
        await flushPromises();
        await tripField().get('.q-field__focusable-action').trigger('click');
        await chooseBoats(form, ['boat-1']);
        const saved = await save(form);

        expect(saved.tripId).toBeUndefined();
    });

    it('goes to the missing trip of a voyage that had one, and shows that the route is missing too', async () => {
        const form = await mountForm({ status: 'ready', water_route_id: null });
        const fieldOf = (label: string) => form.get(`input[aria-label="${label}"]`);
        form.findAllComponents(QSelect)
            .find((select) => select.props('label') === 'programsControlAdmin.trip')!
            .vm.$emit('update:modelValue', '');
        await flushPromises();
        button('programsControlAdmin.saveVoyage').click();

        await vi.waitFor(() =>
            expect(document.activeElement).toBe(fieldOf('programsControlAdmin.trip').element),
        );
        expect(fieldOf('programsControlAdmin.waterRoute').attributes('aria-invalid')).toBe('true');
        expect(form.text()).toContain('programsControlAdmin.tripRequired');
        expect(form.text()).toContain('programsControlAdmin.waterRouteRequired');
        expect(mocks.updateVoyage).not.toHaveBeenCalled();
    });

    it.each([
        { status: 'underway', isDisabled: false },
        { status: 'cancelled', isDisabled: true },
    ])('is disabled only once the voyage can no longer change: $status', async ({ status, isDisabled }) => {
        await mountForm({ status });

        expect(button('programsControlAdmin.saveVoyage').disabled).toBe(isDisabled);
    });
});

describe('the actions on the voyage', () => {
    const ACTIONS = {
        depart: 'programsControl.depart',
        arrive: 'programsControl.arrive',
        revertDepart: 'programsControlAdmin.revertDepart',
        revertArrive: 'programsControlAdmin.revertArrive',
        cancel: 'programsControl.cancelTrip',
        restore: 'programsControl.uncancelTrip',
        withoutTrip: 'programsControlAdmin.voyageWithoutTrip',
        cancelledWithoutTrip: 'programsControlAdmin.cancelledVoyageWithoutTrip',
        dayOver: 'programsControl.uncancelTripDayOver',
    };

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-06-15T18:15:00Z'), toFake: ['Date', 'setInterval', 'clearInterval'] });
        mocks.programTimezone = ref('America/Toronto');
        mocks.tripRows = [
            { id: 'trip-1', scheduled_departure_at: '2026-06-15T18:00:00Z' },
            { id: 'trip-yesterday', scheduled_departure_at: '2026-06-14T18:00:00Z' },
        ];
    });

    afterEach(() => {
        vi.useRealTimers();
        mocks.tripRows = [];
    });

    /** Texts of the section, by their short name above. */
    function shown(form: VueWrapper): string[] {
        const section = form
            .findAllComponents(AppCardSection)
            .find((card) => card.props('label') === 'programsControlAdmin.voyageActions');
        const texts = (section?.findAll('button, p') ?? []).map((element) => element.text());
        return texts.map((text) => Object.entries(ACTIONS).find(([, key]) => key === text)?.[0] ?? text);
    }

    it.each([
        { status: 'draft', trip_id: 'trip-1', expected: ['cancel'] },
        { status: 'draft', trip_id: null, expected: ['withoutTrip'] },
        { status: 'ready', trip_id: 'trip-1', expected: ['depart', 'cancel'] },
        { status: 'ready', trip_id: null, expected: ['withoutTrip'] },
        { status: 'underway', trip_id: 'trip-1', expected: ['arrive', 'revertDepart'] },
        { status: 'underway', trip_id: null, expected: ['arrive', 'revertDepart'] },
        { status: 'completed', trip_id: 'trip-1', expected: ['revertArrive'] },
        { status: 'cancelled', trip_id: 'trip-1', expected: ['restore'] },
        { status: 'cancelled', trip_id: 'trip-yesterday', expected: ['dayOver'] },
        { status: 'cancelled', trip_id: null, expected: ['cancelledWithoutTrip'] },
        // The device no longer has the trip, or has it without its product.
        { status: 'draft', trip_id: 'trip-gone', expected: ['withoutTrip'] },
        { status: 'ready', trip_id: 'trip-gone', expected: ['withoutTrip'] },
        { status: 'underway', trip_id: 'trip-gone', expected: ['arrive', 'revertDepart'] },
        { status: 'cancelled', trip_id: 'trip-gone', expected: ['cancelledWithoutTrip'] },
    ])('$status, on the trip $trip_id: $expected', async ({ expected, ...voyage }) => {
        expect(shown(await mountForm(voyage))).toEqual(expected);
    });

    it('names no trip when the device does not have it, instead of its id', async () => {
        const form = await mountForm({ status: 'ready', trip_id: 'trip-gone' });

        expect(form.text()).not.toContain('trip-gone');
    });

    it('explains as soon as the day of the trip ends', async () => {
        const form = await mountForm({ status: 'cancelled' });

        vi.setSystemTime('2026-06-16T03:59:55Z');
        await vi.advanceTimersByTimeAsync(10_000);

        expect(shown(form)).toEqual(['dayOver']);
    });

    it.each([
        { status: 'cancelled', isShown: true },
        { status: 'ready', isShown: false },
    ])('shows why the trip was cancelled: $status', async ({ status, isShown }) => {
        const form = await mountForm({ status, cancellation_reason: 'Vents trop forts' });

        expect(form.text().includes('programsControlAdmin.cancellationReason')).toBe(isShown);
    });

    describe('the question before it cancels the trip', () => {
        const mountReady = () =>
            mountForm({ status: 'ready' }, [], {
                bookings: collectionOf([{ id: 'b1', trip_id: 'trip-1', contact_email: 'a@example.com', deleted_at: null }]),
                booking_tickets: collectionOf([{ id: 'k1', booking_id: 'b1' }]),
            });
        const cancel = (form: VueWrapper) => form.findAll('button').find((item) => item.text() === ACTIONS.cancel)!;

        beforeEach(() => {
            mocks.confirm.mockReset();
        });

        it('comes once on a double click, and names the trip', async () => {
            const form = await mountReady();
            void cancel(form).trigger('click');
            void cancel(form).trigger('click');
            await flushPromises();

            expect(mocks.confirm).toHaveBeenCalledOnce();
            expect(mocks.confirm.mock.lastCall?.[0].message).toContain('programsControl.emailsToSend');
        });

        it('does not come once the page shows another voyage', async () => {
            const form = await mountReady();
            void cancel(form).trigger('click');
            void form.setProps({ voyageId: 'voyage-2' });
            await flushPromises();

            expect(mocks.confirm).not.toHaveBeenCalled();
        });
    });

    describe('the departure', () => {
        const departButton = (form: VueWrapper) => form.findAll('button').find((item) => item.text() === ACTIONS.depart)!;

        /** The voyage is ready with `boat-1`, which may be on the water with another voyage. */
        function mountReady(otherStatus: string) {
            return mountForm({ status: 'ready' }, [], {
                voyages: collectionOf([
                    { id: 'voyage-1', trip_id: 'trip-1', water_route_id: 'route-1', status: 'ready' },
                    { id: 'voyage-0', trip_id: null, status: otherStatus, started_at: new Date('2026-06-15T15:00:00Z') },
                ]),
                voyage_boat: collectionOf([
                    { id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' },
                    { id: 'vb-0', voyage_id: 'voyage-0', boat_id: 'boat-1' },
                ]),
                boats: collectionOf([{ id: 'boat-1', program_id: 'program-1', name: 'Rabaska 1' }]),
            });
        }

        beforeEach(() => {
            mocks.startDeparture.mockReset();
            mocks.notify.mockReset();
        });

        it('asks first when the boat is on the water', async () => {
            const form = await mountReady('underway');
            expect(form.get('.q-select .q-chip__content').text()).toBe('Rabaska 1 · programsControl.onWaterSince');

            await departButton(form).trigger('click');
            await flushPromises();

            expect(question()?.textContent).toContain('Rabaska 1');
            expect(mocks.startDeparture).not.toHaveBeenCalled();

            await vi.waitFor(() => {
                button('programsControl.departAnyway')?.click();
                expect(question()).toBeNull();
            });
            expect(mocks.startDeparture).toHaveBeenCalledOnce();
            // Nobody changed them: those that another device adds stay too.
            expect(mocks.startDeparture.mock.lastCall?.[0]).toMatchObject({ boatIds: null, guideIds: null });
        });

        it.each([
            { chosen: [], message: 'programsControl.boatsRequired' },
            { chosen: ['boat-1'], message: null },
        ])('needs a boat: $chosen', async ({ chosen, message }) => {
            const form = await mountReady('completed');
            await chooseBoats(form, chosen);
            await departButton(form).trigger('click');
            await flushPromises();

            expect(mocks.startDeparture).toHaveBeenCalledTimes(message === null ? 1 : 0);
            expect(mocks.notify.mock.calls.map(([notice]) => notice.message)).toEqual(message === null ? [] : [message]);
        });

        it.each([['boats'], ['guides'], ['water_routes']] as const)('starts while the list of the %s could not load', async (name) => {
            const { collection, fail } = loadingCollection([]);
            fail();
            const form = await mountForm({ status: 'ready' }, [], {
                voyage_boat: collectionOf([{ id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' }]),
                [name]: shallowRef(collection),
            });
            powerSyncContext(mocks.context).failedLists.value = new Set([name]);
            await flushPromises();

            await departButton(form).trigger('click');
            await flushPromises();

            expect(mocks.startDeparture.mock.lastCall?.[0]).toMatchObject({ boatIds: null });
        });

        it('says that it starts without a boat when the list of the boats could not load', async () => {
            const { collection, fail } = loadingCollection([]);
            fail();
            const form = await mountForm({ status: 'ready' }, [], { boats: shallowRef(collection) });
            failedLists.value = powerSyncContext(mocks.context).failedLists.value = new Set(['boats']);
            await flushPromises();
            expect(form.text()).toContain('programsControl.departWithoutBoatList');

            await departButton(form).trigger('click');
            await flushPromises();
            failedLists.value = new Set();

            expect(mocks.startDeparture.mock.lastCall?.[0]).toMatchObject({ boatIds: null });
        });

        it('starts once on a double click', async () => {
            const form = await mountReady('completed');
            let finish = () => {};
            mocks.startDeparture.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));

            await departButton(form).trigger('click');
            await flushPromises();
            await departButton(form).trigger('click');
            await flushPromises();
            expect(mocks.startDeparture).toHaveBeenCalledOnce();

            finish();
            await flushPromises();
            await departButton(form).trigger('click');
            await flushPromises();
            expect(mocks.startDeparture).toHaveBeenCalledTimes(2);
        });
    });
});

describe('AppControlVoyageEditForm while the device saves another change', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.programTimezone = ref('America/Toronto');
    });

    it.each([
        { answer: 'refuses it', isRefused: true, status: 'underway', boatIds: ['boat-1'], started: '2026-06-15T14:05' },
        { answer: 'saves it', isRefused: false, status: 'completed', boatIds: [], started: '2026-06-15T14:05' },
    ])('keeps what is chosen and typed until the device $answer', async ({ isRefused, status, boatIds, started }) => {
        const form = await mountForm({ started_at: new Date('2026-06-15T18:00:00.000Z') });
        await chooseBoats(form, ['boat-1']);
        await timeInputs(form).started.setValue('2026-06-15T14:05');

        let answer!: () => void;
        saveAction.mockReturnValueOnce(
            new Promise((resolve, reject) => (answer = () => (isRefused ? reject(new Error('disk full')) : resolve()))),
        );
        const arrival = writeLocally('voyages', (voyages) =>
            voyages.update('voyage-1', (draft) => {
                draft.status = 'completed';
            }),
        ).catch(() => undefined);
        await flushPromises();
        // The page shows the arrival, and its form has not moved.
        expect(readyCollection('voyages').get('voyage-1')?.status).toBe('completed');
        expect(boatSelect(form).props()).toMatchObject({ modelValue: ['boat-1'], disable: false });
        expect(button('programsControlAdmin.saveVoyage').disabled).toBe(false);

        answer();
        await arrival;
        await flushPromises();
        expect(readyCollection('voyages').get('voyage-1')?.status).toBe(status);
        expect(boatSelect(form).props()).toMatchObject({ modelValue: boatIds, disable: !isRefused });
        expect(timeInputs(form).started.element.value).toBe(started);
    });

    it.each([
        { change: 'departure', before: null, after: new Date('2026-06-15T18:00:42.000Z') },
        { change: 'undo of the departure', before: new Date('2026-06-15T18:00:42.000Z'), after: null },
    ])('saves only what staff changed, and not the time that the $change just replaced', async ({ before, after }) => {
        const form = await mountForm({ started_at: before });
        await timeInputs(form).scheduled.setValue('2026-06-15T09:45');
        let finish!: () => void;
        saveAction.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
        const change = writeLocally('voyages', (voyages) =>
            voyages.update('voyage-1', (draft) => void Object.assign(draft, { started_at: after })),
        );
        // Another device assigns a boat and changes the route meanwhile.
        const { voyage_boat, voyages } = mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>;
        voyage_boat.value.insert({ id: 'pivot-1', voyage_id: 'voyage-1', boat_id: 'boat-1' });
        voyages.value.update('voyage-1', (draft) => void Object.assign(draft, { water_route_id: 'route-2' }));
        await flushPromises();
        await save(form);

        const [, fields, assignments] = mocks.updateVoyage.mock.calls[0] as [string, object, object];
        const sent = Object.entries({ ...fields, ...assignments }).filter(([, value]) => value !== undefined);
        expect(sent).toEqual([['scheduledDepartureAt', '2026-06-15T13:45:00.000Z']]);
        finish();
        await change;
    });
});
