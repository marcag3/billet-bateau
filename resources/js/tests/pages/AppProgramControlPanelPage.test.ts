import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { computed, ref, shallowRef, type Ref } from 'vue';
import AppControlPanelStartVoyageModal from '../../components/control-panel/AppControlPanelStartVoyageModal.vue';
import AppProgramControlPanelPage from '../../pages/AppProgramControlPanelPage.vue';
import { failedLists } from '../../powersync/failed-lists';
import fr from '../../utilities/locales/fr';
import { button, question } from '../mocks/dialogs';
import { mockLaneLayout } from '../mocks/lane-layout';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({
    board: {} as Record<string, unknown>,
    collections: {} as Record<string, unknown>,
    startDeparture: vi.fn(),
    markArrival: vi.fn(),
    revertDeparture: vi.fn(),
    checkInBooking: vi.fn(),
    sellWalkIn: vi.fn(async () => true),
    releaseSeats: vi.fn(async () => true),
}));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'p1' }, query: {} }),
}));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({
        collections: mocks.collections,
        failedLists,
    }),
}));

vi.mock('../../composables/useControlPanelDayBoard', () => ({
    useControlPanelDayBoard: () => mocks.board,
}));

vi.mock('../../composables/useControlVoyageAdminOps', () => ({
    useControlVoyageAdminOps: () => ({
        startDeparture: mocks.startDeparture,
        markArrival: mocks.markArrival,
        revertDeparture: mocks.revertDeparture,
    }),
}));

vi.mock('../../composables/useManifest', () => ({
    useManifest: () => ({ board: mocks.checkInBooking, sellWalkIn: mocks.sellWalkIn, releaseSeats: mocks.releaseSeats }),
}));

enableAutoUnmount(afterEach);

/** A trip of June 15, by its departure time in UTC. Its two guests are absent once it left. */
function trip(time: string, status: string | null = null) {
    const shown = status === 'underway' || status === 'completed' ? 0 : 2;
    return {
        trip: { id: time, scheduled_departure_at: `2026-06-15T${time}:00Z`, capacity: 4, product_name: 'Rabaska' },
        voyage: status === null ? null : { id: time, status },
        peopleOnBoard: [],
        seats: { capacity: 4, shown, held: 2, free: 4 - shown, awaited: shown },
        pendingTickets: [],
        releasedTickets: [],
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
    const otherDayCards = shallowRef<typeof trips>([]);
    const findTripCard = (tripId: string) =>
        [...tripCards.value, ...otherDayCards.value].find((card) => card.trip.id === tripId) ?? null;
    mocks.board = {
        selectedDateYmd,
        todayYmd: ref('2026-06-15'),
        showFinishedTrips,
        tripCards,
        followTripCard: (tripId: Ref<string>) => ({
            card: computed(() => findTripCard(tripId.value)),
            isReady: computed(() => tripCards.value !== null),
        }),
        loadCard: async (tripId: string) => findTripCard(tripId),
        tripDateYmds: ref(['2026-06-15', '2026-09-05', '2027-01-02']),
        programDateBounds: computed(() => ({ startYmd: '', endYmd: '' })),
        programTimezone: ref('UTC'),
        bookingQuestions: ref([]),
        shiftSelectedDay: vi.fn(),
        goToToday: vi.fn(),
    };
    const wrapper = mountPage(AppProgramControlPanelPage);
    const lane = () => wrapper.get('.snap-x').element as HTMLElement;
    /** Time of the first card in view. */
    const firstInView = () => wrapper.findAll('section')[lane().scrollLeft / 300].attributes('id');

    return { wrapper, tripCards, otherDayCards, selectedDateYmd, showFinishedTrips, lane, firstInView };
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
        mocks.collections = {
            boats: shallowRef(localCollection([{ id: 'boat-1', program_id: 'p1', name: 'Rabaska 1', capacity: 4 }])),
            guides: shallowRef(localCollection([{ id: 'guide-1', program_id: 'p1', name: 'Marie' }])),
        };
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
            // Nobody changed them: another device may have, and the departure keeps them.
            expect(mocks.startDeparture.mock.lastCall?.[0]).toMatchObject({ boatIds: null, guideIds: null });
        };

        await confirmDeparture(false);
        expect(dialog.props()).toMatchObject({ open: true, submitting: false });

        await confirmDeparture(true);
        expect(dialog.props('open')).toBe(false);
    });

    it('waits for the voyages on the water before a departure, with Enter too, and lets staff close the dialog', async () => {
        const rows = [{ id: 'v-0', trip_id: null, status: 'underway', started_at: new Date('2026-06-14T11:00:00Z') }];
        const { collection, finish } = loadingCollection(rows);
        Object.assign(mocks.collections, {
            voyages: shallowRef(collection),
            voyage_boat: shallowRef(localCollection([{ id: 'vb-1', voyage_id: 'v-0', boat_id: 'boat-1' }])),
            boats: shallowRef(localCollection([{ id: 'boat-1', program_id: 'p1', name: 'Rabaska 1', capacity: 4 }])),
            guides: shallowRef(localCollection([{ id: 'guide-1', program_id: 'p1', name: 'Marie' }])),
        });
        const boarding = trip('14:30', 'ready');
        Object.assign(boarding, { initialBoatIds: ['boat-1'], initialGuideIds: ['guide-1'] });
        const { wrapper } = openPanel([boarding]);
        await flushPromises();
        await wrapper.findAll('section button').find((button) => button.text() === 'Départ')!.trigger('click');
        await flushPromises();
        mocks.startDeparture.mockReset().mockResolvedValue(true);
        const submit = async () => {
            document.querySelector('.q-dialog form')!.dispatchEvent(new Event('submit', { cancelable: true }));
            await flushPromises();
        };

        await submit();
        expect(mocks.startDeparture).not.toHaveBeenCalled();
        expect(question()).toBeNull();
        expect(document.querySelector('.q-dialog form [type="submit"] .q-spinner')).not.toBeNull();
        expect(button(fr.common.cancel).disabled).toBe(false);

        finish();
        await flushPromises();
        await submit();
        expect(question()?.textContent).toContain('Rabaska 1');
        expect(mocks.startDeparture).not.toHaveBeenCalled();
    });

    it('offers only the guides of the open program, and names those of a trip on the water', async () => {
        Object.assign(mocks.collections, {
            guides: shallowRef(
                localCollection([
                    { id: 'guide-1', program_id: 'p1', name: 'Marie' },
                    { id: 'guide-2', program_id: 'p2', name: 'Paul' },
                ]),
            ),
        });
        const onWater = trip('14:00', 'underway');
        Object.assign(onWater, { initialGuideIds: ['guide-1'] });
        const { wrapper } = openPanel([onWater, trip('14:30', 'ready')]);
        await flushPromises();
        expect(wrapper.get('#trip-14\\:00').find('[title="Marie"]').exists()).toBe(true);

        await wrapper.findAll('section button').find((button) => button.text() === 'Départ')!.trigger('click');
        await flushPromises();

        expect(wrapper.getComponent(AppControlPanelStartVoyageModal).props('guideOptions')).toEqual([
            { value: 'guide-1', label: 'Marie', isRetired: false },
        ]);
    });

    it('goes back to a trip that left the screen when its arrival is undone', async () => {
        const onWater = trip('14:00', 'underway');
        const { wrapper, tripCards, firstInView } = openPanel([onWater, ...upcoming]);
        await flushPromises();
        await wrapper.get('#trip-14\\:00').findAll('button').find((item) => item.text() === 'Arrivée')!.trigger('click');
        await flushPromises();
        button(fr.programsControl.arriveConfirmButton).click();
        // Closing it gives the focus back to the page, up to 300 ms later.
        await vi.waitFor(() => expect(question()).toBeNull());
        const [voyageId, undo] = mocks.markArrival.mock.lastCall!;
        expect([voyageId, undo.caption]).toEqual(['14:00', '14 h, Rabaska']);
        tripCards.value = [trip('14:00', 'completed'), ...upcoming];
        await flushPromises();
        expect(wrapper.find('#trip-14\\:00').exists()).toBe(false);

        tripCards.value = [onWater, ...upcoming];
        undo.showTrip();
        await flushPromises();

        expect(firstInView()).toBe('trip-14:00');
        expect(document.activeElement?.id).toBe('trip-14:00-title');
    });

    it('names the trip in the notice of a departure or an arrival confirmed after the panel changed day', async () => {
        mocks.collections = {
            boats: shallowRef(localCollection([{ id: 'boat-1', program_id: 'p1', name: 'Rabaska 1', capacity: 4 }])),
            guides: shallowRef(localCollection([{ id: 'guide-1', program_id: 'p1', name: 'Marie' }])),
        };
        const boarding = trip('14:30', 'ready');
        Object.assign(boarding, { initialBoatIds: ['boat-1'], initialGuideIds: ['guide-1'] });
        const trips = [trip('14:00', 'underway'), boarding];
        const { wrapper, tripCards } = openPanel(trips);
        await flushPromises();
        const openThenChangeDay = async (action: string) => {
            tripCards.value = trips;
            await flushPromises();
            await wrapper.findAll('section button').find((item) => item.text() === action)!.trigger('click');
            await flushPromises();
            tripCards.value = [];
            await flushPromises();
        };

        mocks.startDeparture.mockReset().mockResolvedValue(true);
        await openThenChangeDay('Départ');
        button(fr.programsControl.confirmDepart).click();
        await flushPromises();
        expect(mocks.startDeparture.mock.lastCall?.[0].undo.caption).toBe('14 h 30, Rabaska');

        mocks.markArrival.mockClear();
        await openThenChangeDay('Arrivée');
        button(fr.programsControl.arriveConfirmButton).click();
        await vi.waitFor(() => expect(question()).toBeNull());
        expect(mocks.markArrival.mock.lastCall?.[1].caption).toBe('14 h, Rabaska');
    });

    it('names the trip and asks before it undoes a departure from the menu', async () => {
        const { wrapper } = openPanel([trip('14:00', 'underway')]);
        await flushPromises();
        await wrapper.get('[aria-label="Plus d\'actions pour cette sortie, départ de 14 h"]').trigger('click');
        await flushPromises();
        document.querySelector<HTMLElement>('.q-menu .q-item')!.click();
        await flushPromises();
        expect(question()?.textContent).toContain('14 h, Rabaska');
        expect(mocks.revertDeparture).not.toHaveBeenCalled();

        // Its red button does nothing until the dialog has opened.
        await vi.waitFor(() => {
            button(fr.programsControlAdmin.revertDepart)?.click();
            expect(question()).toBeNull();
        });

        expect(mocks.revertDeparture.mock.calls).toEqual([['14:00']]);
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
            guides: shallowRef(localCollection([{ id: 'guide-1', program_id: 'p1', name: 'Marie' }])),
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

describe('AppProgramControlPanelPage on a day that is not today', () => {
    const DATE = 'lundi 15 juin 2026, 14 h 30';
    const ticketOf = (guest: string, index = 0) => ({
        id: `${guest}-${index}`,
        name: index === 0 ? guest : `${guest} ${index}`,
        booking_id: guest,
        ticket_type_id: null,
    });

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime('2026-06-16T10:00:00Z');
        mockLaneLayout({ laneWidth: 700, itemWidth: 300 });
        mocks.checkInBooking.mockReset().mockResolvedValue(true);
    });

    afterEach(() => {
        mocks.collections = {};
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    async function openDay(status: string | null = null) {
        const group = [ticketOf('Zoé'), ticketOf('Zoé', 1)];
        const card = {
            ...trip('14:30', status),
            pendingTickets: [ticketOf('Luc'), ticketOf('Marie'), ...group],
        };
        const panel = openPanel([card as unknown as ReturnType<typeof trip>]);
        await flushPromises();
        return panel;
    }

    const board = async (name: string) => {
        button(`Embarquer ${name}, départ de 14 h 30`).click();
        await flushPromises();
    };
    const boarded = () => mocks.checkInBooking.mock.calls.map(([input]) => input.bookingId);
    const confirmBoarding = () =>
        vi.waitFor(() => {
            [...(question()?.querySelectorAll('button') ?? [])].at(-1)?.click();
            expect(question()).toBeNull();
        });

    it('shows the date before the first guest boards, and not again for the next ones', async () => {
        await openDay();
        expect(button('Embarquer Luc, départ de 14 h 30').classList.contains('bg-primary')).toBe(false);

        await board('Luc');
        expect(question()?.textContent).toContain(DATE);
        expect(boarded()).toEqual([]);
        await confirmBoarding();
        expect(boarded()).toEqual(['Luc']);

        await board('Marie');
        expect(question()).toBeNull();
        expect(boarded()).toEqual(['Luc', 'Marie']);
    });

    it('asks again after a refusal, and after another day was shown', async () => {
        const { selectedDateYmd } = await openDay();
        await board('Luc');
        button('Annuler').click();
        await vi.waitFor(() => expect(question()).toBeNull());
        expect(boarded()).toEqual([]);

        await board('Luc');
        await confirmBoarding();
        selectedDateYmd.value = '2026-06-14';
        await flushPromises();
        selectedDateYmd.value = '2026-06-15';
        await flushPromises();

        await board('Marie');
        expect(question()?.textContent).toContain(DATE);
    });

    it('shows the date among the guests of a group, which counts as the question of the day', async () => {
        await openDay();
        await board('Zoé (2)');
        expect(document.querySelector('[aria-labelledby="ticket-select-title"]')?.textContent).toContain(DATE);

        await vi.waitFor(() => {
            button('Embarquer (2)').click();
            expect(boarded()).toEqual(['Zoé']);
        });
        await board('Luc');
        expect(boarded()).toEqual(['Zoé', 'Luc']);
    });

    it('passes on the guest of a question whose trip was deleted meanwhile, for the refusal to say so', async () => {
        const { tripCards } = await openDay();
        await board('Luc');
        tripCards.value = [];
        await confirmBoarding();

        expect(mocks.checkInBooking.mock.calls).toMatchObject([[{ bookingId: 'Luc', tickets: [ticketOf('Luc')] }]]);
        expect(await mocks.checkInBooking.mock.lastCall![0].currentCard()).toBeNull();
    });

    it('marks the guests of a group who boarded on another device', async () => {
        const { tripCards } = await openDay();
        await board('Zoé (2)');
        const [card] = tripCards.value;
        tripCards.value = [
            {
                ...card,
                peopleOnBoard: [{ id: 'passenger-1', booking_id: 'Zoé', booking_ticket_id: 'Zoé-1' }],
                pendingTickets: [ticketOf('Zoé')],
            } as unknown as typeof card,
        ];
        await flushPromises();
        expect(document.querySelector('.q-dialog')?.textContent).toContain('Zoé 1 · Déjà à bord');

        await vi.waitFor(() => {
            button('Embarquer (1)').click();
            expect(mocks.checkInBooking).toHaveBeenCalled();
        });
        expect(mocks.checkInBooking.mock.lastCall![0].tickets).toEqual([ticketOf('Zoé')]);
        expect(await mocks.checkInBooking.mock.lastCall![0].currentCard()).toEqual(tripCards.value[0]);
    });

    it('asks for a guest of last evening whose trip is still on the water', async () => {
        await openDay('underway');
        await board('Luc');
        expect(question()?.textContent).toContain(DATE);
    });

    it('says why nothing can be sold once the ticket types could not load, instead of nothing at the click', async () => {
        const { collection, fail } = loadingCollection([]);
        mocks.collections.ticket_types = shallowRef(collection);
        await openDay();
        button('Ajouter un client sans réservation (2 places libres), départ de 14 h 30').click();
        await flushPromises();
        expect(document.querySelector('[aria-labelledby="walk-in-title"]')).toBeNull();

        fail();
        failedLists.value = new Set(['ticket_types']);
        await flushPromises();
        const sale = document.querySelector('[aria-labelledby="walk-in-title"]')?.textContent;
        failedLists.value = new Set();

        expect(sale).toContain(fr.sync.listsFailed.title);
        expect(sale).not.toContain(fr.publicBooking.noTicketTypes);
    });

    it('shows the date in the sale to a guest without a booking', async () => {
        await openDay();
        button('Ajouter un client sans réservation (2 places libres), départ de 14 h 30').click();
        await flushPromises();
        expect(document.querySelector('[aria-labelledby="walk-in-title"]')?.textContent).toContain(DATE);
    });

    it('keeps the trip of the sale and its time when the day changes, and when the trip moves', async () => {
        const { tripCards, otherDayCards } = await openDay();
        button('Ajouter un client sans réservation (2 places libres), départ de 14 h 30').click();
        await flushPromises();
        const sale = () => document.querySelector('[aria-labelledby="walk-in-title"]')?.textContent;
        expect(sale()).toContain('Départ de 14 h 30');

        const [card] = tripCards.value;
        otherDayCards.value = [card];
        tripCards.value = [];
        await flushPromises();
        expect(sale()).toContain('Départ de 14 h 30');
        expect(sale()).toContain('2 places libres');

        otherDayCards.value = [
            { ...card, trip: { ...card.trip, scheduled_departure_at: trip('16:00').trip.scheduled_departure_at } },
        ];
        await flushPromises();
        expect(sale()).toContain('Départ de 16 h');
        expect(sale()).not.toContain("n'existe plus");
    });

    it.each([
        ['Enregistrer et embarquer', false],
        ['Enregistrer', true],
    ])('counts the date shown in the sale as the question only when it boards (%s)', async (action, asksAgain) => {
        mocks.collections = {
            ticket_types: shallowRef(
                localCollection([{ id: 'adult', program_id: 'p1', title: 'Adulte', price_cents: 2500 }]),
            ),
        };
        await openDay();
        button('Ajouter un client sans réservation (2 places libres), départ de 14 h 30').click();
        await flushPromises();
        const name = document.querySelector<HTMLInputElement>('[aria-label="Nom du contact"]')!;
        name.value = 'Sam';
        name.dispatchEvent(new Event('input'));
        await flushPromises();
        button(action).click();
        await vi.waitFor(() => expect(document.querySelector('[aria-labelledby="walk-in-title"]')).toBeNull());

        await board('Luc');
        expect(question() !== null).toBe(asksAgain);
    });

    it('keeps the sale open when it is refused', async () => {
        mocks.collections = {
            ticket_types: shallowRef(
                localCollection([{ id: 'adult', program_id: 'p1', title: 'Adulte', price_cents: 2500 }]),
            ),
        };
        mocks.sellWalkIn.mockClear().mockResolvedValueOnce(false);
        await openDay();
        button('Ajouter un client sans réservation (2 places libres), départ de 14 h 30').click();
        await flushPromises();
        const name = () => document.querySelector<HTMLInputElement>('[aria-label="Nom du contact"]');
        name()!.value = 'Sam';
        name()!.dispatchEvent(new Event('input'));
        await flushPromises();
        button('Enregistrer').click();
        await vi.waitFor(() => expect(mocks.sellWalkIn).toHaveBeenCalledOnce());
        await flushPromises();
        expect(name()?.value).toBe('Sam');

        button('Enregistrer').click();
        await vi.waitFor(() => expect(name()).toBeNull());
    });

    it('suggests the guests of the program in the sale, from the bookings on the device', async () => {
        const booking = { trip_id: 'july', contact_email: 'helene@example.com', contact_phone: null, deleted_at: null, confirmation_expires_at: null };
        mocks.collections = {
            bookings: shallowRef(
                localCollection([
                    { ...booking, id: 'b1', program_id: 'p1', contact_name: 'Hélène Roy' },
                    { ...booking, id: 'b2', program_id: 'p2', contact_name: 'Hélène Cyr' },
                ]),
            ),
            booking_tickets: shallowRef(localCollection([{ id: 'k1', booking_id: 'b1', country: 'FR' }])),
            trips: shallowRef(localCollection([{ id: 'july', scheduled_departure_at: new Date('2025-07-10T15:00:00Z') }])),
        };
        await openDay();
        button('Ajouter un client sans réservation (2 places libres), départ de 14 h 30').click();
        await flushPromises();
        const name = document.querySelector<HTMLInputElement>('[aria-label="Nom du contact"]')!;
        name.value = 'helene';
        name.dispatchEvent(new Event('input'));
        await flushPromises();

        const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
        expect(options.map((option) => option.textContent)).toEqual([
            'Hélène Royhelene@example.comDernière visite : 10 juill. 2025',
        ]);
        options[0]!.click();
        await flushPromises();
        expect(document.querySelector('.q-dialog .q-select .q-field__native')?.textContent).toBe('France');
    });

    it('boards a guest of today at once', async () => {
        vi.setSystemTime('2026-06-15T14:10:00Z');
        await openDay();
        expect(button('Embarquer Luc, départ de 14 h 30').classList.contains('bg-primary')).toBe(true);

        await board('Luc');
        expect(question()).toBeNull();
        expect(boarded()).toEqual(['Luc']);
    });
});
