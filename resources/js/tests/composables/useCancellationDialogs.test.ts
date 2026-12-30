import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { defineComponent, h } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { useCancellationDialogs } from '../../composables/useCancellationDialogs';
import type { TripWithRelationsRow } from '../../powersync/joined-queries';
import type { VoyageOutput } from '../../powersync/voyages.collection';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, settleDialogs } from '../mocks/dialogs';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({
    rows: {} as Record<string, Record<string, unknown>[]>,
    load: async (): Promise<void> => {},
}));

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({
        collections: new Proxy({}, { get: (_target, name: string) => ({
                value: {
                    // The rows are not loaded: only a read that waits finds them.
                    toArray: [],
                    toArrayWhenReady: async () => {
                        await mocks.load();
                        return mocks.rows[name] ?? [];
                    },
                },
            }), }),
    }),
}));

enableAutoUnmount(afterEach);

const trip = {
    id: 'trip-1',
    scheduled_departure_at: '2026-06-15T18:00:00Z',
    product_name: 'Rabaska',
} as TripWithRelationsRow;
const voyage = { id: 'voyage-1', status: 'ready' } as VoyageOutput;

function booking(id: string, overrides: Record<string, unknown> = {}) {
    return { id, trip_id: 'trip-1', contact_email: `${id}@example.com`, deleted_at: null, ...overrides };
}

function tickets(bookingId: string, count: number) {
    return Array.from({ length: count }, () => ({ booking_id: bookingId }));
}

const onOk = vi.fn<(text?: unknown) => Promise<boolean>>();
let opener: HTMLElement;

const emptyPage = { render: () => null };

async function open(show: (dialogs: ReturnType<typeof useCancellationDialogs>) => unknown): Promise<VueWrapper> {
    const wrapper = mount(
        defineComponent({
            setup() {
                const dialogs = useCancellationDialogs();
                return () => h('button', { onClick: () => show(dialogs) });
            },
        }),
        {
            attachTo: document.body,
            global: {
                plugins: [
                    [Quasar, quasarOptions],
                    createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: emptyPage }] }),
                    createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
                ],
            },
        },
    );
    opener = wrapper.element as HTMLElement;
    opener.focus();
    opener.click();
    await flushPromises();
    await vi.advanceTimersByTimeAsync(400);
    return wrapper;
}

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const lines = () => [...(dialog()?.querySelectorAll('p') ?? [])].map((line) => line.textContent);
const buttons = () => [...(dialog()?.querySelectorAll<HTMLElement>('.q-btn') ?? [])];

/** What the page shows of the trip, at any time. */
let current: { trip: TripWithRelationsRow; voyage: VoyageOutput | null } | null;

const cancelTrip = () =>
    open(({ confirmCancelTrip }) => confirmCancelTrip({ currentTrip: async () => current, timezone: 'America/Toronto', onOk }));

const uncancelTrip = () => {
    current = { trip, voyage: { ...voyage, status: 'cancelled' } };
    return open(({ confirmUncancelTrip }) =>
        confirmUncancelTrip({ currentTrip: () => current, timezone: 'America/Toronto', onOk }),
    );
};

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
    onOk.mockReset().mockResolvedValue(true);
    mocks.rows = {};
    mocks.load = async () => {};
    current = { trip, voyage };
});

afterEach(() => {
    vi.useRealTimers();
});

describe('useCancellationDialogs', () => {
    it('counts what cancelling the trip reaches, and only that', async () => {
        mocks.rows = {
            bookings: [
                booking('b1'),
                booking('b2', { confirmation_expires_at: '2026-06-15T12:10:00Z' }),
                booking('b3', { contact_email: null }),
                booking('expired', { confirmation_expires_at: '2026-06-15T11:50:00Z' }),
                booking('cancelled', { deleted_at: '2026-06-14T12:00:00Z' }),
                booking('elsewhere', { trip_id: 'trip-2' }),
            ],
            booking_tickets: [
                ...tickets('b1', 4),
                ...tickets('b2', 3),
                ...tickets('b3', 1),
                ...tickets('expired', 2),
                ...tickets('cancelled', 2),
                ...tickets('elsewhere', 2),
            ],
            passengers: [
                { id: 'p1', voyage_id: 'voyage-1', booking_ticket_id: 'b1-1' },
                { id: 'p2', voyage_id: 'voyage-1' },
                { id: 'p3', voyage_id: 'voyage-2' },
                // Another device boarded the same guest.
                { id: 'p4', voyage_id: 'voyage-1', booking_ticket_id: 'b1-1' },
            ],
        };
        await cancelTrip();

        expect(lines()).toEqual([
            expect.stringMatching(/^15 juin 2026, 14\D+00 · Rabaska$/),
            '3 réservations seront annulées (8 billets).',
            '2 personnes déjà à bord resteront sur le manifeste.',
            '2 courriels partiront aux clients dès que cet appareil sera synchronisé.',
            "1 réservation n'a pas d'adresse courriel : avertissez ce client.",
        ]);
        expect(buttons().map((button) => button.textContent)).toEqual(['Garder la sortie', 'Annuler la sortie']);
        expect(buttons()[1].className).toContain('bg-negative');
    });

    it('warns that deleting the departure takes everyone off its manifest', async () => {
        mocks.rows = {
            passengers: [
                { id: 'p1', voyage_id: 'voyage-1', booking_ticket_id: 'ticket-1' },
                { id: 'p2', voyage_id: 'voyage-1' },
                { id: 'p3', voyage_id: 'voyage-2' },
                // Another device boarded the same guest.
                { id: 'p4', voyage_id: 'voyage-1', booking_ticket_id: 'ticket-1' },
            ],
        };
        await open(({ confirmDeleteVoyage }) => confirmDeleteVoyage({ voyageId: 'voyage-1', onOk }));
        expect(lines()[0]).toBe('2 personnes embarquées seront retirées du manifeste.');

        // They board while the question is open: staff did not read about them.
        mocks.rows.passengers = [...mocks.rows.passengers, { id: 'p5', voyage_id: 'voyage-1' }];
        buttons()[1].click();
        await flushPromises();

        expect(onOk).toHaveBeenCalledExactlyOnceWith(['p1', 'p2', 'p4']);
    });

    describe('of a program', () => {
        const onOpenVoyages = vi.fn();
        const onOpenTrips = vi.fn();
        const deleteProgram = () =>
            open(({ confirmDeleteProgram }) =>
                confirmDeleteProgram({
                    program: { id: 'program-1', name: 'Été' },
                    timezone: 'America/Toronto',
                    onOk,
                    onOpenVoyages,
                    onOpenTrips,
                }),
            );
        const departure = (id: string, status: string, overrides: Record<string, unknown> = {}) => ({
            id,
            program_id: 'program-1',
            trip_id: id,
            status,
            ...overrides,
        });

        beforeEach(() => {
            onOpenVoyages.mockReset();
            onOpenTrips.mockReset();
            mocks.rows = {
                trips: [
                    { id: 'late', scheduled_departure_at: '2026-06-15T18:00:00Z' },
                    { id: 'early', scheduled_departure_at: '2026-06-02T02:30:00Z' },
                ],
                passengers: ['late', 'early', 'without-trip'].map((id) => ({ id: `guest-${id}`, voyage_id: id })),
            };
        });

        it.each(['draft', 'ready', 'underway'])('says who holds it back instead of asking: %s', async (status) => {
            mocks.rows.voyages = [departure('early', status)];
            await deleteProgram();

            expect(lines()).toEqual([
                expect.stringMatching(/^Voyage du 1 juin 2026, 22\D+30 : marquez son arrivée/),
            ]);
            buttons()[1].click();
            await flushPromises();

            expect(onOpenVoyages).toHaveBeenCalledExactlyOnceWith('2026-06-01');
            expect(onOk).not.toHaveBeenCalled();
        });

        it('counts the departures and opens the day of the earliest', async () => {
            mocks.rows.voyages = [departure('late', 'ready'), departure('early', 'underway')];
            await deleteProgram();

            expect(lines()).toEqual([expect.stringMatching(/^2 voyages, le premier du 1 juin 2026, 22\D+30 : /)]);
            buttons()[1].click();
            await flushPromises();

            expect(onOpenVoyages).toHaveBeenCalledExactlyOnceWith('2026-06-01');
        });

        it('opens no day for a departure whose trip was deleted, which the list shows under none', async () => {
            mocks.rows.voyages = [
                departure('without-trip', 'underway', { trip_id: null, started_at: '2026-06-03T14:00:00Z' }),
            ];
            await deleteProgram();

            expect(lines()).toEqual([expect.stringMatching(/^Voyage du 3 juin 2026, 10\D+00 : /)]);
            buttons()[1].click();
            await flushPromises();

            expect(onOpenVoyages).toHaveBeenCalledExactlyOnceWith(null);
        });

        const upcoming = (id: string, overrides: Record<string, unknown> = {}) =>
            booking(id, { program_id: 'program-1', trip_id: 'late', ...overrides });

        it('counts the bookings still to come, says to cancel their trips first, and opens the day of the first', async () => {
            mocks.rows.trips.push({ id: 'tonight', scheduled_departure_at: '2026-06-16T01:00:00Z' });
            mocks.rows.bookings = [
                upcoming('b1', { trip_id: 'tonight' }),
                upcoming('b2'),
                upcoming('held', { confirmation_expires_at: '2026-06-15T12:10:00Z' }),
            ];
            await deleteProgram();

            expect(lines()).toEqual([expect.stringMatching(/^3 réservations sont à venir, la première le 15 juin 2026, 14\D+00\. Annulez d'abord vos sorties à venir/)]);
            buttons()[1].click();
            await flushPromises();

            expect(onOpenTrips).toHaveBeenCalledExactlyOnceWith('2026-06-15');
            expect(onOk).not.toHaveBeenCalled();
        });

        it.each(['draft', 'ready'])('counts a trip of today that is late and has not left: %s', async (status) => {
            vi.setSystemTime('2026-06-15T20:00:00Z');
            mocks.rows.voyages = [departure('late', status)];
            mocks.rows.passengers = [];
            mocks.rows.bookings = [upcoming('b1')];
            await deleteProgram();

            expect(lines()).toEqual([expect.stringMatching(/^Une réservation est à venir, le 15 juin 2026, 14\D+00\. /)]);
        });

        it.each([
            { state: 'is cancelled', change: { deleted_at: '2026-06-14T12:00:00Z' } },
            { state: 'was not confirmed in time', change: { confirmation_expires_at: '2026-06-15T11:50:00Z' } },
            { state: 'was for the day before', change: { trip_id: 'early' } },
            { state: 'is of another program', change: { program_id: 'program-2' } },
            { state: 'is on a cancelled trip', change: {}, status: 'cancelled' },
            { state: 'is on a trip that left', change: {}, status: 'completed' },
        ])('asks as before when the booking $state', async ({ change, status }) => {
            mocks.rows.voyages = status === undefined ? [] : [departure('late', status)];
            mocks.rows.bookings = [upcoming('b1', change)];
            await deleteProgram();

            expect(lines()).toEqual(['Supprimer « Été » et toutes ses données ? Cette action est irréversible.']);
        });

        it.each([
            { state: 'has arrived', voyages: [departure('early', 'completed')] },
            { state: 'was cancelled', voyages: [departure('early', 'cancelled')] },
            { state: 'is empty', voyages: [departure('empty', 'underway')] },
            { state: 'is of another program', voyages: [departure('early', 'underway', { program_id: 'program-2' })] },
        ])('asks as before when the departure $state', async ({ voyages }) => {
            mocks.rows.voyages = voyages;
            await deleteProgram();

            expect(lines()).toEqual([
                'Supprimer « Été » et toutes ses données ? Cette action est irréversible.',
            ]);
            buttons()[1].click();
            await flushPromises();

            expect(onOk).toHaveBeenCalledOnce();
        });
    });

    it('gives the planned departure too when it is not the time of the trip', async () => {
        await open(({ confirmCancelTrip }) =>
            confirmCancelTrip({
                currentTrip: () => ({
                    trip,
                    voyage: { ...voyage, scheduled_departure_at: new Date('2026-06-15T18:15:00Z') },
                }),
                timezone: 'America/Toronto',
                onOk,
            }),
        );

        expect(lines()[1]).toBe('Départ prévu : 14 h 15');
    });

    it('promises no email for a trip without a booking', async () => {
        await cancelTrip();

        expect(lines().slice(1)).toEqual(['Aucune réservation à annuler.']);
    });

    it('names the dialog and starts on the button that gives up', async () => {
        await cancelTrip();

        expect(document.getElementById(dialog()?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
            'Annuler cette sortie ?',
        );
        expect(document.activeElement).toBe(buttons()[0]);
    });

    it('closes with Escape without doing anything, and gives the focus back', async () => {
        await cancelTrip();

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27 }));
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', keyCode: 27 }));
        await vi.advanceTimersByTimeAsync(400);

        expect(dialog()).toBeNull();
        expect(onOk).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(opener);
    });

    it('stays open when the second click of a double click lands beside it', async () => {
        await cancelTrip();
        buttons()[0].click();
        await vi.advanceTimersByTimeAsync(400);
        const clickBeside = () =>
            document.querySelector('.q-dialog__backdrop')?.dispatchEvent(new MouseEvent('mousedown'));

        opener.click();
        await flushPromises();
        await vi.advanceTimersByTimeAsync(100);
        clickBeside();
        await vi.advanceTimersByTimeAsync(400);
        expect(dialog()).not.toBeNull();

        clickBeside();
        await vi.advanceTimersByTimeAsync(400);
        expect(dialog()).toBeNull();
    });

    it('acts once on the red button', async () => {
        await cancelTrip();

        buttons()[1].click();
        await vi.advanceTimersByTimeAsync(400);

        expect(onOk).toHaveBeenCalledOnce();
        expect(dialog()).toBeNull();
    });

    it.each([
        ['  Vents trop forts ', 'Vents trop forts'],
        ['', ''],
    ])('gives the reason that guests will read: "%s"', async (typed, reason) => {
        await cancelTrip();

        const field = dialog()?.querySelector<HTMLInputElement>('input');
        expect(dialog()?.textContent).toContain('Les clients le liront dans leur courriel.');
        expect(document.activeElement).toBe(buttons()[0]);
        field!.value = typed;
        field!.dispatchEvent(new Event('input'));
        await flushPromises();
        buttons()[1].click();
        await vi.advanceTimersByTimeAsync(400);

        expect(onOk).toHaveBeenCalledExactlyOnceWith(reason);
    });

    it('keeps a reason that is too long on screen, and says the limit until it is shorter', async () => {
        await cancelTrip();
        const field = dialog()!.querySelector<HTMLInputElement>('input')!;
        const type = async (text: string) => {
            field.value = text;
            field.dispatchEvent(new Event('input'));
            await vi.advanceTimersByTimeAsync(400);
        };
        expect(dialog()?.textContent).toContain('0 / 150');

        await type('é'.repeat(160));
        expect(dialog()?.textContent).toContain('Trop long : 150 caractères au maximum.');
        expect(dialog()?.textContent).toContain('160 / 150');
        buttons()[1].click();
        await vi.advanceTimersByTimeAsync(400);
        expect(field.value).toBe('é'.repeat(160));
        expect(document.activeElement).toBe(field);
        expect(onOk).not.toHaveBeenCalled();

        // The server counts an emoji as one character, after it has taken the outer spaces off.
        await type(` ${'⛵🌊'.repeat(75)} `);
        expect(dialog()?.textContent).not.toContain('Trop long');
        buttons()[1].click();
        await vi.advanceTimersByTimeAsync(400);
        expect(onOk).toHaveBeenCalledExactlyOnceWith('⛵🌊'.repeat(75));
        expect(dialog()).toBeNull();
    });

    it.each([
        { answer: 'saved', isSaved: true },
        { answer: 'refused', isSaved: false },
    ])('keeps the reason until the device answers, and Back waits for it: $answer', async ({ isSaved }) => {
        let answer!: (isSaved: boolean) => void;
        onOk.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const Page = defineComponent({
            setup() {
                const { confirmCancelTrip } = useCancellationDialogs();
                return () =>
                    h('button', { onClick: () => confirmCancelTrip({ currentTrip: () => current, timezone: 'UTC', onOk }) });
            },
        });
        const router = createRouter({
            history: createMemoryHistory(),
            routes: [{ path: '/', component: Page }, { path: '/elsewhere', component: emptyPage }],
        });
        await router.push('/');
        const page = mount(RouterView, {
            attachTo: document.body,
            global: {
                plugins: [[Quasar, quasarOptions], router, createI18n({ legacy: false, locale: 'fr', messages: { fr } })],
            },
        });
        await page.get('button').trigger('click');
        await settleDialogs();
        const reason = dialog()!.querySelector('input')!;
        reason.value = 'Orage';
        reason.dispatchEvent(new Event('input'));
        buttons()[1].click();
        await settleDialogs();
        void router.push('/elsewhere');
        await settleDialogs();
        expect(router.currentRoute.value.path).toBe('/');
        expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);

        answer(isSaved);
        await settleDialogs();
        expect(router.currentRoute.value.path).toBe(isSaved ? '/elsewhere' : '/');
        expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(isSaved ? 0 : 2);
        if (!isSaved) {
            button('Continuer la modification').click();
            await settleDialogs();
            expect(dialog()!.querySelector('input')!.value).toBe('Orage');
        }
    });

    it('counts the bookings that come back with the trip', async () => {
        mocks.rows = {
            bookings: [
                booking('b1', { deleted_at: '2026-06-15T10:00:00Z', cancelled_by_voyage_id: 'voyage-1' }),
                booking('not-synced-yet'),
                booking('by-guest', { deleted_at: '2026-06-14T12:00:00Z' }),
            ],
            booking_tickets: [...tickets('b1', 2), ...tickets('not-synced-yet', 1), ...tickets('by-guest', 5)],
        };
        await uncancelTrip();

        expect(lines()[1]).toBe('2 réservations seront rétablies (3 billets).');
        expect(buttons().map((button) => button.textContent)).toEqual(['Laisser annulée', 'Rétablir la sortie']);
    });

    const cancelBooking = (ticketCount = 2) =>
        open(({ confirmCancelBooking }) =>
            void confirmCancelBooking({ bookingId: 'b1', name: 'asd', ticketCount, departure: '14 h', onOk }),
        );

    describe('while the bookings load', () => {
        let finishLoading: () => void;
        const settle = async () => {
            await flushPromises();
            await vi.advanceTimersByTimeAsync(400);
        };
        const notices = () =>
            [...document.querySelectorAll('.q-notification__message')].map((notice) => notice.textContent);

        beforeEach(() => {
            const loading = new Promise<void>((resolve) => (finishLoading = resolve));
            mocks.load = () => loading;
            mocks.rows = { bookings: [booking('b1')], booking_tickets: tickets('b1', 2) };
        });

        it.each([
            ['cancel', cancelTrip],
            ['restore', uncancelTrip],
            ['cancel a booking', () => cancelBooking()],
        ])('opens a single dialog on a double click: %s', async (_action, ask) => {
            await ask();
            opener.click();
            await settle();
            expect(dialog()).toBeNull();

            finishLoading();
            await settle();
            opener.click();
            await settle();
            expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);

            buttons()[0].click();
            await settle();
            expect(dialog()).toBeNull();

            opener.click();
            await settle();
            expect(dialog()).not.toBeNull();
        });

        it('asks nothing about a trip that another device just cancelled', async () => {
            await cancelTrip();
            current = { trip, voyage: { ...voyage, status: 'cancelled' } };
            finishLoading();
            await settle();

            expect(dialog()).toBeNull();
            expect(notices()).toContain(fr.programsControl.cancelTripBlocked);
        });

        it.each<[string, Record<string, Record<string, unknown>[]>, string]>([
            [
                'left',
                { voyages: [{ id: 'v', trip_id: 'trip-1', status: 'underway' }] },
                fr.programsControl.cancelBookingAfterDeparture,
            ],
            ['boarded', { passengers: [{ id: 'p1', booking_id: 'b1' }] }, fr.programsControlAdmin.cancelLockedByCheckIn],
            [
                'was cancelled by its guest',
                { bookings: [booking('b1', { deleted_at: '2026-06-15T11:00:00Z' })] },
                fr.programsControlAdmin.bookingAlreadyCancelled,
            ],
            ['was deleted', { bookings: [] }, fr.programsControlAdmin.bookingNotFound],
        ])('asks nothing about a booking that %s meanwhile', async (_change, rows, reason) => {
            await cancelBooking();
            mocks.rows = { ...mocks.rows, ...rows };
            finishLoading();
            await settle();

            expect(dialog()).toBeNull();
            expect(notices()).toContain(reason);
        });

        it.each([
            ['restored', () => ({ trip, voyage })],
            ['deleted', () => null],
        ])('asks nothing about a trip that another device just %s', async (_change, change) => {
            await uncancelTrip();
            current = change();
            finishLoading();
            await settle();

            expect(dialog()).toBeNull();
            expect(notices()).toContain(fr.programsControl.uncancelTripBlocked);
        });

        it('opens nothing over the page that staff went to', async () => {
            const wrapper = await cancelTrip();
            wrapper.unmount();
            finishLoading();
            await settle();

            expect(dialog()).toBeNull();
        });

        it.each([
            ['a trip', cancelTrip],
            ['a booking', () => cancelBooking()],
        ])('says when the bookings cannot be read, and answers the next click: %s', async (_what, ask) => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            mocks.load = async () => {
                throw new Error('collection in error');
            };
            await ask();
            expect(dialog()).toBeNull();
            expect(notices()).toContain(fr.programsControl.errorGeneric);

            mocks.load = async () => {};
            opener.click();
            await settle();
            expect(dialog()).not.toBeNull();
        });

        it('answers the next click when the first read never ends', async () => {
            await cancelTrip();
            mocks.load = async () => {};
            opener.click();
            await settle();

            expect(dialog()).not.toBeNull();
        });
    });

    it('says that a whole group is cancelled, and that its guest gets an email', async () => {
        mocks.rows = { trips: [{ ...trip }], bookings: [booking('b1'), booking('b2')] };
        await cancelBooking();

        expect(lines()).toEqual([
            'asd · 2 billets · 14 h',
            "Toute la réservation sera annulée. Vous pourrez la rétablir s'il reste des places.",
            '1 courriel partira au client dès que cet appareil sera synchronisé.',
        ]);
        expect(buttons().map((button) => button.textContent)).toEqual([
            'Garder la réservation',
            'Annuler la réservation',
        ]);

        buttons()[1].click();
        await flushPromises();
        expect(onOk).toHaveBeenCalledExactlyOnceWith({ isEmailAnnounced: true });
    });

    const TELL_THE_GUEST = 'Aucun courriel ne sera envoyé : avertissez le client.';
    const NOBODY_TO_TELL = 'Aucun courriel ne sera envoyé.';

    it.each<[string, Record<string, Record<string, unknown>[]>, string]>([
        ['no address', { bookings: [booking('b1', { contact_email: ' ' })] }, TELL_THE_GUEST],
        ['on hold', { bookings: [booking('b1', { confirmation_expires_at: '2026-06-15T12:10:00Z' })] }, TELL_THE_GUEST],
        ['past trip', { trips: [{ ...trip, scheduled_departure_at: new Date('2026-06-15T11:59:00Z') }] }, NOBODY_TO_TELL],
    ])('promises no email when the server sends none: %s', async (_case, rows, expected) => {
        mocks.rows = { trips: [{ ...trip }], bookings: [booking('b1')], ...rows };
        await cancelBooking();

        expect(lines().at(-1)).toBe(expected);

        buttons()[1].click();
        await flushPromises();
        expect(onOk).toHaveBeenCalledExactlyOnceWith({ isEmailAnnounced: false });
    });

    it('promises no email for a booking without a ticket', async () => {
        mocks.rows = { trips: [{ ...trip }], bookings: [booking('b1')] };
        await cancelBooking(0);

        expect(lines().at(-1)).toBe(TELL_THE_GUEST);
    });
});
