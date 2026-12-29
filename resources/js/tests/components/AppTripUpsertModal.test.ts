import { enableAutoUnmount, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { quasarOptions } from '../../quasar.options';
import { setLocale } from '../../utilities/i18n';
import fr from '../../utilities/locales/fr';
import { powerSyncContext } from '../mocks/powersync-context';
import { tripDialog } from '../mocks/trip-dialog';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';
import { saveAction } from '../mocks/in-memory-transactor';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

const PROGRAM_ID = 'program-1';
const PRODUCT_ID = '01HZY7R5TS4QXF58T1TEF0C8WX';
/** In the order of the keys that PostgreSQL gives back. */
const STORED =
    '{"notes": "Groupe scolaire", "policy": "custom", "max_per_booking": 6, "min_per_booking": 2, "allowed_ticket_type_ids": ["adult", "deleted"]}';

async function openTrip(
    ticketSetup: string | null,
    voyageRows: { id: string; status: string }[] = [],
    { departure = '2026-06-15T15:00:00Z', bookings = [], minutes }: {
        departure?: string;
        bookings?: Record<string, unknown>[];
        /** Of the route, which the product only has with them. */
        minutes?: number;
    } = {},
) {
    const collection = (rows: { id: string }[] = []) => shallowRef(localCollection(rows));
    const row = (id: string, rest: object) => ({ id, program_id: PROGRAM_ID, ...rest });
    const trips = collection([
        row('trip-1', {
            product_id: PRODUCT_ID,
            scheduled_departure_at: departure,
            ticket_setup: ticketSetup,
        }),
        row('trip-2', { product_id: PRODUCT_ID, scheduled_departure_at: '2026-06-16T18:00:00Z', ticket_setup: null }),
    ]);
    const voyages = collection(voyageRows.map(({ id, status }) => row(id, { trip_id: 'trip-1', status })));
    mocks.context = {
        activeProgramIdRef: ref(PROGRAM_ID),
        collections: {
            programs: collection([row(PROGRAM_ID, { timezone: 'America/Toronto' })]),
            products: collection([row(PRODUCT_ID, { name: 'Rabaska', capacity: 10, water_route_id: 'loop' })]),
            boat_types: collection(),
            water_routes: collection(minutes === undefined ? [] : [row('loop', { name: 'Boucle', duration_minutes: minutes })]),
            ticket_types: collection([row('adult', { title: 'Adulte' }), row('child', { title: 'Enfant' })]),
            trips,
            voyages,
            bookings: collection(bookings.map((booking, index) => row(`booking-${index}`, booking))),
            passengers: collection([row('passenger-1', { booking_id: 'booking-boarded' })]),
        },
    };
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            {
                path: '/:programId',
                name: 'trips',
                component: tripDialog(),
            },
            {
                path: '/:programId/control-context/voyages/:voyageId/edit',
                name: 'control.voyages.edit',
                component: { template: '<div />' },
            },
        ],
    });
    await router.push(`/${PROGRAM_ID}?tripModal=edit&tripId=trip-1`);
    mount(RouterView, {
        attachTo: document.body,
        global: {
            plugins: [
                [Quasar, quasarOptions],
                router,
                createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
            ],
        },
    });
    await settleDialogs();

    return Object.assign(
        () => (trips.value.get('trip-1') as unknown as { ticket_setup: string | null }).ticket_setup,
        {
            router,
            trips: trips.value,
            voyages: voyages.value,
            trip: () => trips.value.get('trip-1') as unknown as Record<string, string | null>,
            sync: async (name: 'trips' | 'products', id: string, change: Record<string, string>): Promise<void> => {
                (mocks.context.collections as Record<string, typeof trips>)[name]!.value.update(id, (draft) => {
                    Object.assign(draft, change);
                });
                await settleDialogs();
            },
        },
    );
}

const field = (label: string) =>
    [...document.querySelectorAll<HTMLInputElement>('.q-dialog input, .q-dialog textarea')].find(
        (input) => input.getAttribute('aria-label') === label,
    );

async function type(label: string, value: string): Promise<void> {
    const input = field(label)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settleDialogs();
}

async function choose(selector: string, label: string): Promise<void> {
    [...document.querySelectorAll<HTMLElement>(selector)].find((element) => element.textContent?.trim() === label)!.click();
    await settleDialogs();
}

const save = () => button(fr.tripsList.saveChanges);

const errorOf = (label: string) =>
    field(label)?.getAttribute('aria-invalid') === 'true'
        ? field(label)?.closest('.q-field')?.querySelector('[role="alert"]')?.textContent
        : undefined;

async function submit(): Promise<void> {
    save().click();
    await settleDialogs();
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:50:00Z') });
});

afterEach(() => {
    vi.useRealTimers();
});

it.each([
    { departure: '2026-06-16T03:30:00Z', minutes: 60, end: 'Fin le lendemain à 00 h 30.' },
    { departure: '2026-06-16T03:30:00Z', minutes: 39 * 60, end: 'Fin à 14 h 30, 2 jours plus tard.' },
    // The clocks go back at 2:00 in this night.
    { departure: '2026-11-01T03:30:00Z', minutes: 240, end: 'Fin le lendemain à 02 h 30.' },
    { departure: '2026-06-16T03:30:00Z', minutes: 30, end: undefined },
])('says when a trip ends on a later day: $minutes minutes from $departure', async ({ departure, minutes, end }) => {
    await openTrip(null, [], { departure, minutes });

    const shown = document.querySelector('.q-dialog')?.textContent?.replace(/\s/g, ' ');
    expect(shown?.match(/Fin (le lendemain )?à [^.]*\./)?.[0]).toBe(end);
});

it('shows the constraints of a trip and saves their changes', async () => {
    const savedSetup = await openTrip(STORED);
    expect([...document.querySelectorAll('.q-dialog .q-select .q-chip')].map((chip) => chip.textContent)).toEqual([
        expect.stringContaining('Adulte'),
        expect.stringContaining(fr.common.unknownTicketType),
    ]);
    expect(field(fr.templateDaysList.minPerBooking)?.value).toBe('2');
    expect(field(fr.templateDaysList.maxPerBooking)?.value).toBe('6');
    expect(field(fr.templateDaysList.constraintNotes)?.value).toBe('Groupe scolaire');

    await type(fr.templateDaysList.minPerBooking, '3');
    await type(fr.templateDaysList.maxPerBooking, '');
    await submit();

    expect(JSON.parse(savedSetup()!)).toEqual({
        policy: 'custom',
        allowed_ticket_type_ids: ['adult', 'deleted'],
        min_per_booking: 3,
        max_per_booking: null,
        notes: 'Groupe scolaire',
    });
});

it('refuses a limit that is not a whole number, and keeps it to be corrected', async () => {
    const savedSetup = await openTrip(STORED);
    await type(fr.templateDaysList.maxPerBooking, '7,5');
    await submit();

    const maximum = field(fr.templateDaysList.maxPerBooking)!;
    expect(maximum.value).toBe('7,5');
    expect(maximum.closest('.q-field')?.textContent).toContain("Entrez un nombre entier d'au moins 1.");
    expect(savedSetup()).toBe(STORED);
});

it('refuses a limit that is too large, unless the trip already has it', async () => {
    const stored = JSON.stringify({ ...JSON.parse(STORED), max_per_booking: 20_000 });
    const savedSetup = await openTrip(stored);
    const maximum = () => field(fr.templateDaysList.maxPerBooking)!;
    await type(fr.templateDaysList.maxPerBooking, '20001');
    await submit();

    expect(maximum().closest('.q-field')?.textContent).toContain('Trop grand : 9999 au maximum.');
    expect(savedSetup()).toBe(stored);

    await type(fr.templateDaysList.maxPerBooking, '20000');
    await type(fr.templateDaysList.minPerBooking, '3');
    await submit();
    expect(JSON.parse(savedSetup()!)).toMatchObject({ min_per_booking: 3, max_per_booking: 20_000 });
});

it('adds constraints to a trip, once a ticket type is chosen', async () => {
    const savedSetup = await openTrip(null);
    await choose('.q-dialog .q-radio', fr.templateDaysList.ticketPolicyCustom);
    await submit();
    expect(errorOf(fr.templateDaysList.allowedTicketTypes)).toBe('Sélectionnez au moins un type de billet.');
    expect(document.activeElement).toBe(field(fr.templateDaysList.allowedTicketTypes));
    expect(savedSetup()).toBeNull();

    field(fr.templateDaysList.allowedTicketTypes)!.click();
    await settleDialogs();
    await choose('.q-menu .q-item', 'Enfant');
    await submit();

    expect(JSON.parse(savedSetup()!)).toMatchObject({ policy: 'custom', allowed_ticket_type_ids: ['child'] });
});

it('shows every error of a new trip at once, and goes to the first', async () => {
    const { router, trips } = await openTrip(null);
    await router.push(`/${PROGRAM_ID}?tripModal=create`);
    await settleDialogs();
    await choose('.q-dialog .q-radio', fr.templateDaysList.ticketPolicyCustom);
    await type(fr.templateDaysList.minPerBooking, '0');
    button(fr.tripsList.create).click();
    await settleDialogs();

    expect(
        [
            fr.tripsList.scheduledDepartureDate,
            fr.tripsList.scheduledDepartureTime,
            fr.tripsList.product,
            fr.templateDaysList.allowedTicketTypes,
            fr.templateDaysList.minPerBooking,
        ].map(errorOf),
    ).toEqual([
        'La date du départ est obligatoire.',
        "L'heure du départ est obligatoire.",
        'Le produit est obligatoire.',
        'Sélectionnez au moins un type de billet.',
        "Entrez un nombre entier d'au moins 1.",
    ]);
    expect(document.activeElement).toBe(field(fr.tripsList.scheduledDepartureDate));
    expect(trips.size).toBe(2);
});

it('removes the constraints of a trip', async () => {
    const savedSetup = await openTrip(STORED);
    await choose('.q-dialog .q-radio', fr.templateDaysList.ticketPolicyDefaults);
    await submit();

    expect(savedSetup()).toBeNull();
});

it('leaves the constraints out of a save that does not change them', async () => {
    const savedSetup = await openTrip(STORED);
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    await submit();

    expect(savedSetup()).toBe(STORED);
});

const state = () => document.querySelector('.q-dialog [data-testid="trip-state"]')?.textContent ?? '';
const voyageLink = () =>
    [...document.querySelectorAll<HTMLAnchorElement>('.q-dialog a')].find((link) =>
        link.textContent?.includes(fr.tripsList.openVoyage),
    );

it('shows that the trip is cancelled, live, and links to its current voyage', async () => {
    const { voyages } = await openTrip(null, [
        { id: 'voyage-1', status: 'draft' },
        { id: 'voyage-2', status: 'cancelled' },
    ]);

    expect(state()).toContain('Annulé');
    expect(voyageLink()?.getAttribute('href')).toBe(
        `/${PROGRAM_ID}/control-context/voyages/voyage-2/edit?date=2026-06-15`,
    );

    voyages.update('voyage-2', (draft) => {
        Object.assign(draft, { status: 'ready' });
    });
    await settleDialogs();
    expect(state()).toContain('Embarquement');
});

it('shows a trip without a voyage as scheduled, without a link', async () => {
    await openTrip(null);

    expect(state()).toContain('Prévu');
    expect(voyageLink()).toBeUndefined();
});

it('asks before the link to the voyage loses changes', async () => {
    const { router } = await openTrip(null, [{ id: 'voyage-1', status: 'cancelled' }]);
    await type(fr.tripsList.scheduledDepartureTime, '16:30');

    voyageLink()!.click();
    await settleDialogs();
    expect(question()).not.toBeNull();
    expect(router.currentRoute.value.name).toBe('trips');

    button(fr.unsavedChanges.discard).click();
    await settleDialogs();
    expect(router.currentRoute.value.name).toBe('control.voyages.edit');
});

it('keeps what is typed when a sync changes the trip or its product, and follows the rest', async () => {
    const { sync, trip } = await openTrip(STORED);
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    await type(fr.templateDaysList.constraintNotes, 'Classe de 6e');

    await sync('products', PRODUCT_ID, { name: 'Grand rabaska' });
    await sync('trips', 'trip-1', { scheduled_departure_at: '2026-06-17T15:00:00Z' });

    expect(field(fr.tripsList.scheduledDepartureTime)?.value).toBe('16:30');
    expect(field(fr.templateDaysList.constraintNotes)?.value).toBe('Classe de 6e');
    expect(field(fr.tripsList.scheduledDepartureDate)?.value).toBe('2026-06-17');

    await submit();
    expect(trip().scheduled_departure_at).toBe('2026-06-17T20:30:00.000Z');
    expect(JSON.parse(trip().ticket_setup!)).toMatchObject({ notes: 'Classe de 6e', min_per_booking: 2 });
});

it('keeps a field that was emptied, and its error, when a sync changes the trip', async () => {
    const { sync, trip } = await openTrip(null);
    await type(fr.tripsList.scheduledDepartureTime, '');
    await sync('trips', 'trip-1', { scheduled_departure_at: '2026-06-17T15:00:00Z' });

    expect(field(fr.tripsList.scheduledDepartureTime)?.value).toBe('');
    await submit();
    expect(errorOf(fr.tripsList.scheduledDepartureTime)).toBe("L'heure du départ est obligatoire.");
    expect(trip().scheduled_departure_at).toBe('2026-06-17T15:00:00Z');
});

it('has nothing left to lose once the changes are saved', async () => {
    const { router } = await openTrip(STORED);
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    await type(fr.templateDaysList.constraintNotes, ' Classe de 6e ');
    await submit();

    await router.push(`/${PROGRAM_ID}`);
    await settleDialogs();
    expect(question()).toBeNull();
});

it('leaves the changes that were given up out of the next trip', async () => {
    const { router } = await openTrip(null);
    await type(fr.tripsList.scheduledDepartureTime, '16:30');

    void router.push(`/${PROGRAM_ID}?tripModal=edit&tripId=trip-2`);
    await settleDialogs();
    button(fr.unsavedChanges.discard).click();
    await settleDialogs();

    expect(field(fr.tripsList.scheduledDepartureDate)?.value).toBe('2026-06-16');
    expect(field(fr.tripsList.scheduledDepartureTime)?.value).toBe('14:00');
});

it('keeps what is typed, and says so, when the device cannot save it', async () => {
    const { trip } = await openTrip(null);
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    saveAction.mockRejectedValueOnce(new Error('disk full'));
    await submit();

    expect(trip().scheduled_departure_at).toBe('2026-06-15T15:00:00Z');
    expect(field(fr.tripsList.scheduledDepartureTime)?.value).toBe('16:30');
    expect(document.body.textContent).toContain(fr.tripsList.errorGeneric);

    await submit();
    expect(trip().scheduled_departure_at).toBe('2026-06-15T20:30:00.000Z');
});

const guest = (contact_email: string | null, rest: object = {}) => ({
    trip_id: 'trip-1',
    contact_email,
    deleted_at: null,
    confirmation_expires_at: null,
    ...rest,
});
const questionLines = () => [...(question()?.querySelectorAll('p') ?? [])].map((line) => line.textContent);

it('says how many guests get an email before it saves another time', async () => {
    const { trip } = await openTrip(null, [], {
        bookings: [
            guest('a@example.com'),
            guest('b@example.com'),
            guest(null),
            guest('hold@example.com', { confirmation_expires_at: '2026-06-15T15:00:00Z' }),
            guest('cancelled@example.com', { deleted_at: '2026-06-14T15:00:00Z' }),
            guest('boarded@example.com', { id: 'booking-boarded' }),
            guest('elsewhere@example.com', { trip_id: 'trip-2' }),
        ],
    });
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    await submit();

    expect(questionLines()).toEqual([
        expect.stringMatching(/^15 juin 2026, 11\D+00 · Rabaska$/),
        expect.stringMatching(/^Nouveau départ : 15 juin 2026, 16\D+30$/),
        '2 courriels partiront aux clients dès que cet appareil sera synchronisé.',
        "1 réservation n'a pas d'adresse courriel : avertissez ce client.",
    ]);
    expect(trip().scheduled_departure_at).toBe('2026-06-15T15:00:00Z');

    button(fr.tripsList.reschedule).click();
    await settleDialogs();
    expect(trip().scheduled_departure_at).toBe('2026-06-15T20:30:00.000Z');
});

it.each([
    ['announced', 'a@example.com', { announced_previous_departure_at: '2026-06-15T15:00:00.000Z' }],
    ['not announced', null, {}],
])('tells the server whether emails were announced for the new time: %s', async (_case, address, metadata) => {
    await openTrip(null, [], { bookings: [guest(address)] });
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    await submit();
    button(fr.tripsList.reschedule).click();
    await settleDialogs();

    expect(saveAction.mock.lastCall?.[0][0]?.metadata).toEqual({ action_program_id: PROGRAM_ID, ...metadata });
});

it('leaves the form as it was when the new time is given up', async () => {
    const { trip } = await openTrip(null, [], { bookings: [guest('a@example.com')] });
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    save().focus();
    await submit();
    pressEscape();
    await settleDialogs();

    expect(question()).toBeNull();
    expect(trip().scheduled_departure_at).toBe('2026-06-15T15:00:00Z');
    expect(field(fr.tripsList.scheduledDepartureTime)?.value).toBe('16:30');
    expect(document.activeElement).toBe(save());

    await submit();
    expect(question()).not.toBeNull();
});

it('asks nothing when the new time is past: nobody gets an email', async () => {
    const { trip } = await openTrip(null, [], { bookings: [guest('a@example.com')] });
    await type(fr.tripsList.scheduledDepartureTime, '10:00');
    await submit();

    expect(question()).toBeNull();
    expect(trip().scheduled_departure_at).toBe('2026-06-15T14:00:00.000Z');
});

it('keeps the seconds of a time that nobody changed, and asks nothing', async () => {
    const { trip } = await openTrip(STORED, [], {
        departure: '2026-06-15T15:00:42Z',
        bookings: [guest('a@example.com')],
    });
    await type(fr.templateDaysList.minPerBooking, '3');
    await submit();

    expect(question()).toBeNull();
    expect(JSON.parse(trip().ticket_setup!)).toMatchObject({ min_per_booking: 3 });
    expect(trip().scheduled_departure_at).toBe('2026-06-15T15:00:42Z');
});

it('says that a trip with a cancelled booking cannot be deleted, in place of the button', async () => {
    await openTrip(null, [], { bookings: [guest('cancelled@example.com', { deleted_at: '2026-06-14T15:00:00Z' })] });

    expect(button(fr.tripsList.delete)).toBeUndefined();
    expect(document.body.textContent).toContain(fr.tripsList.deleteBlocked);
});

it('keeps a trip that another device booked while staff read the question', async () => {
    setLocale('fr');
    const { trips } = await openTrip(null);
    button(fr.tripsList.delete).click();
    await settleDialogs();
    const { bookings } = mocks.context.collections as Record<string, { value: ReturnType<typeof localCollection> }>;
    bookings!.value.insert({ id: 'booking-new', ...guest('new@example.com') });
    [...question()!.querySelectorAll('button')].at(-1)!.click();
    await settleDialogs();

    expect(trips.has('trip-1')).toBe(true);
    expect([...document.querySelectorAll('.q-notification')].map(({ textContent }) => textContent).join()).toContain(fr.tripsList.deleteBlocked);
});
