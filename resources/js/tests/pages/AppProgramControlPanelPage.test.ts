import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { QLayout, QPageContainer, Quasar } from 'quasar';
import { computed, h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppControlPanelStartVoyageModal from '../../components/control-panel/AppControlPanelStartVoyageModal.vue';
import AppProgramControlPanelPage from '../../pages/AppProgramControlPanelPage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, question } from '../mocks/dialogs';
import { mockLaneLayout } from '../mocks/lane-layout';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({
    board: {} as Record<string, unknown>,
    collections: {} as Record<string, unknown>,
    startDeparture: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'p1' }, query: {} }),
}));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => ({
        collections: new Proxy(mocks.collections, { get: (target, name: string) => target[name] ?? { value: null } }),
    }),
}));

vi.mock('../../composables/useControlPanelDayBoard', () => ({
    useControlPanelDayBoard: () => mocks.board,
}));

vi.mock('../../composables/useControlPanelVoyageOps', () => ({
    useControlPanelVoyageOps: () => ({ startDeparture: mocks.startDeparture }),
}));

enableAutoUnmount(afterEach);

/** A trip of June 15, by its departure time in UTC. */
function trip(time: string, status: string | null = null) {
    return {
        trip: { id: time, scheduled_departure_at: `2026-06-15T${time}:00Z`, capacity: 4, product_name: 'Rabaska' },
        voyage: status === null ? null : { id: time, status },
        passengers: [],
        bookedCount: 2,
        activeBookedCount: 2,
        pendingBookingGroups: [],
        activePendingBookingGroups: [],
        releasedBookingGroups: [],
        ticketTypeIdsByTicketId: {},
        initialBoatIds: [],
        initialGuideIds: [],
    };
}

const morning = ['09:00', '10:00', '11:00', '12:00', '13:00'];
const upcoming = ['14:30', '15:00', '15:30', '16:00'].map((time) => trip(time));

function openPanel(trips: ReturnType<typeof trip>[]) {
    const tripCards = shallowRef(trips);
    const selectedDateYmd = ref('2026-06-15');
    const showFinishedTrips = ref(false);
    mocks.board = {
        selectedDateYmd,
        todayYmd: ref('2026-06-15'),
        isReady: ref(true),
        showFinishedTrips,
        tripCards,
        findTripCard: () => null,
        tripDateYmds: ref(['2026-06-15', '2026-09-05', '2027-01-02']),
        programDateBounds: computed(() => ({ startYmd: '', endYmd: '' })),
        programTimezone: ref('UTC'),
        bookingQuestions: ref([]),
        shiftSelectedDay: vi.fn(),
        goToToday: vi.fn(),
    };
    const wrapper = mount(
        { render: () => h(QLayout, () => h(QPageContainer, () => h(AppProgramControlPanelPage))) },
        {
            attachTo: document.body,
            global: {
                plugins: [
                    createPinia(),
                    [Quasar, quasarOptions],
                    createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
                ],
            },
        },
    );
    const lane = () => wrapper.get('.snap-x').element as HTMLElement;
    /** Time of the first card in view. */
    const firstInView = () => wrapper.findAll('section')[lane().scrollLeft / 300].attributes('id');

    return { wrapper, tripCards, selectedDateYmd, showFinishedTrips, lane, firstInView };
}

describe('AppProgramControlPanelPage at 14:10', () => {
    const scrollTo = vi.fn();

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime('2026-06-15T14:10:00Z');
        mockLaneLayout({ laneWidth: 700, itemWidth: 300 });
        scrollTo.mockReset();
        vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(function (
            this: Element,
            options?: ScrollToOptions | number,
        ) {
            const { left, behavior } = options as ScrollToOptions;
            scrollTo(behavior);
            this.scrollLeft = left ?? 0;
        });
    });

    afterEach(() => {
        mocks.collections = {};
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('opens on the departure of 14:30, without an animation and without taking the focus', async () => {
        const { firstInView } = openPanel([...morning.map((time) => trip(time, 'underway')), ...upcoming]);
        await flushPromises();

        expect(firstInView()).toBe('trip-14:30');
        expect(scrollTo.mock.calls).toEqual([['instant']]);
        expect(document.activeElement).toBe(document.body);
    });

    it('keeps the cards in place when a sync adds or finishes trips before them', async () => {
        const { tripCards, firstInView } = openPanel([
            ...morning.map((time) => trip(time, 'underway')),
            ...upcoming,
        ]);
        await flushPromises();

        tripCards.value = [trip('08:00', 'underway'), ...tripCards.value];
        await flushPromises();
        expect(firstInView()).toBe('trip-14:30');

        tripCards.value = [...morning.map((time) => trip(time, 'completed')), ...upcoming];
        await flushPromises();
        expect(firstInView()).toBe('trip-14:30');
        expect(scrollTo).toHaveBeenCalledOnce();
    });

    it('counts the completed trips, and shows them in the bar without moving the cards', async () => {
        const { wrapper, showFinishedTrips, firstInView } = openPanel([
            ...morning.map((time) => trip(time, 'completed')),
            ...upcoming,
        ]);
        await flushPromises();
        expect(wrapper.text()).toContain('Afficher les sorties terminées (5)');
        expect(wrapper.get('nav').text()).toContain('Sorties 1 à 2 sur 4');

        showFinishedTrips.value = true;
        await flushPromises();

        expect(firstInView()).toBe('trip-14:30');
        expect(wrapper.get('nav').text()).toContain('Sorties 6 à 7 sur 9');
        expect(wrapper.findAll('.trip-bar-button--added')).toHaveLength(5);
    });

    it.each([
        ['14:45', ['Sortie : 14 h 30', 'Départ prévu : 14 h 45']],
        ['14:30', []],
    ])('names both times in the departure dialog only when they differ (planned at %s)', async (plannedAt, times) => {
        const boarding = trip('14:30', 'ready');
        Object.assign(boarding.voyage!, { scheduled_departure_at: `2026-06-15T${plannedAt}:00Z` });
        const { wrapper } = openPanel([boarding]);
        await flushPromises();

        await wrapper.findAll('section button').find((button) => button.text() === 'Départ')!.trigger('click');
        await flushPromises();

        const dialog = document.querySelector('.q-dialog')!;
        expect([...dialog.querySelectorAll('.text-weight-medium')].map((line) => line.textContent)).toEqual(times);
    });

    it('closes the departure dialog only once the departure started', async () => {
        const boarding = trip('14:30', 'ready');
        Object.assign(boarding, { initialBoatIds: ['boat-1'], initialGuideIds: ['guide-1'] });
        const { wrapper } = openPanel([boarding]);
        await flushPromises();
        await wrapper.findAll('section button').find((button) => button.text() === 'Départ')!.trigger('click');
        await flushPromises();
        const dialog = wrapper.getComponent(AppControlPanelStartVoyageModal);
        const confirmDeparture = async (isStarted: boolean) => {
            mocks.startDeparture.mockReset().mockResolvedValue(isStarted);
            button(fr.programsControl.confirmDepart).click();
            await flushPromises();
            expect(mocks.startDeparture).toHaveBeenCalledOnce();
            expect(mocks.startDeparture.mock.lastCall?.[0]).toMatchObject({
                boatIds: ['boat-1'],
                guideIds: ['guide-1'],
            });
        };

        await confirmDeparture(false);
        expect(dialog.props()).toMatchObject({ open: true, submitting: false });

        await confirmDeparture(true);
        expect(dialog.props('open')).toBe(false);
    });

    it('asks before a departure with a boat of the plan that is on the water since another day', async () => {
        Object.assign(mocks.collections, {
            voyages: shallowRef(
                localCollection([
                    { id: 'v-0', trip_id: null, status: 'underway', started_at: new Date('2026-06-14T11:00:00Z') },
                ]),
            ),
            voyage_boat: shallowRef(localCollection([{ id: 'vb-1', voyage_id: 'v-0', boat_id: 'boat-1' }])),
            voyage_guide: shallowRef(localCollection([{ id: 'vg-1', voyage_id: 'v-0', guide_id: 'guide-1' }])),
            boats: shallowRef(localCollection([{ id: 'boat-1', program_id: 'p1', name: 'Rabaska 1', capacity: 4 }])),
            guides: shallowRef(localCollection([{ id: 'guide-1', name: 'Marie' }])),
            trips: shallowRef(localCollection()),
            products: shallowRef(localCollection()),
        });
        const boarding = trip('14:30', 'ready');
        Object.assign(boarding, { initialBoatIds: ['boat-1'], initialGuideIds: ['guide-1'] });
        const { wrapper } = openPanel([boarding]);
        await flushPromises();
        await wrapper.findAll('section button').find((button) => button.text() === 'Départ')!.trigger('click');
        await flushPromises();
        const dialog = wrapper.getComponent(AppControlPanelStartVoyageModal);
        const chips = [...document.querySelectorAll('.q-select .q-chip__content')].map((chip) => chip.textContent?.replace(/\s/g, ' '));
        expect(chips).toEqual([
            "Rabaska 1 · sur l'eau depuis le 14 juin, 11 h · Capacité : 4",
            "Marie · sur l'eau depuis le 14 juin, 11 h",
        ]);

        mocks.startDeparture.mockReset().mockResolvedValue(true);
        button(fr.programsControl.confirmDepart).click();
        await flushPromises();
        expect(question()?.textContent).toContain('Rabaska 1, Marie · ');
        button(fr.programsControl.onWaterBack).click();
        await flushPromises();
        expect(mocks.startDeparture).not.toHaveBeenCalled();
        expect(dialog.props()).toMatchObject({ open: true, submitting: false });

        await vi.waitFor(() => expect(question()).toBeNull());
        button(fr.programsControl.confirmDepart).click();
        await flushPromises();
        await vi.waitFor(() => {
            button(fr.programsControl.departAnyway)?.click();
            expect(question()).toBeNull();
        });
        expect(mocks.startDeparture).toHaveBeenCalledOnce();
        expect(dialog.props('open')).toBe(false);
    });

    it.each([
        [false, 'smooth'],
        [true, 'instant'],
    ])('goes to any trip from the bar (reduced motion: %s)', async (matches, behavior) => {
        vi.stubGlobal('matchMedia', () => ({ matches }));
        const { wrapper, firstInView } = openPanel([
            ...morning.map((time) => trip(time, 'underway')),
            ...upcoming,
        ]);
        await flushPromises();

        const button = wrapper.findAll('nav button')[1];
        expect(button.get('.sr-only').text()).toBe("10 h, Rabaska, Sur l'eau, 0/4 places prises");
        await button.trigger('click');

        expect(firstInView()).toBe('trip-10:00');
        expect(document.activeElement?.id).toBe('trip-10:00-title');
        expect(scrollTo).toHaveBeenLastCalledWith(behavior);
    });

    it('offers the next day with a trip on an empty day', async () => {
        const { wrapper, selectedDateYmd } = openPanel([]);
        const nextDay = () => wrapper.findAll('button').find((button) => button.text().includes('Prochaine sortie'));

        await nextDay()?.trigger('click');
        expect(selectedDateYmd.value).toBe('2026-09-05');
        expect(nextDay()?.text()).toContain('Prochaine sortie : 2 janvier 2027');

        await nextDay()?.trigger('click');
        expect(nextDay()).toBeUndefined();
    });
});
