import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Notify, Quasar } from 'quasar';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import AppControlBookingEditDialog from '../../components/control-panel/AppControlBookingEditDialog.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { pressEscape } from '../mocks/dialogs';
import { saveAction } from '../mocks/in-memory-transactor';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

type Row = Record<string, unknown>;
type Data = Record<string, Row[]>;

const collections = () =>
    mocks.context.collections as Record<string, { value: ReturnType<typeof collectionOf>['value'] }>;

function collectionOf(rows: Row[]) {
    return shallowRef(localCollection(rows));
}

function ticket(id: string, name: string, overrides: Row = {}): Row {
    return {
        id,
        booking_id: 'booking-1',
        ticket_type_id: 'adult',
        name,
        email: null,
        country: 'CA',
        custom_fields: null,
        released_at: null,
        ...overrides,
    };
}

function passenger(ticketId: string, name: string): Row {
    return {
        id: `passenger-${ticketId}`,
        voyage_id: 'voyage-1',
        name,
        booking_id: 'booking-1',
        booking_ticket_id: ticketId,
    };
}

function useData(data: Data = {}): void {
    const trip = { program_id: 'program-1', product_id: 'product-1' };
    const rows: Data = {
        programs: [{ id: 'program-1', booking_questions: null, timezone: 'America/Toronto' }],
        products: [{ id: 'product-1', name: 'Rabaska', boat_type_id: null, water_route_id: 'route-1', capacity: 6 }],
        trips: [
            { ...trip, id: 'trip-1', scheduled_departure_at: '2026-06-15T15:00:00Z' },
            { ...trip, id: 'trip-2', scheduled_departure_at: '2026-06-15T18:00:00Z' },
        ],
        bookings: [
            {
                id: 'booking-1',
                program_id: 'program-1',
                trip_id: 'trip-1',
                contact_name: 'Marie',
                contact_email: 'marie@example.com',
                contact_phone: null,
                deleted_at: null,
                confirmation_expires_at: null,
            },
        ],
        booking_tickets: [ticket('t1', 'Marie'), ticket('t2', 'Marie'), ticket('t3', 'Luc')],
        ticket_types: [{ id: 'adult', program_id: 'program-1', title: 'Adulte', price_cents: 2500 }],
        voyages: [{ id: 'voyage-1', program_id: 'program-1', trip_id: 'trip-1', status: 'ready' }],
        ...data,
    };
    const names = [
        ...Object.keys(rows),
        ...['boat_types', 'water_routes', 'voyage_boat', 'voyage_guide', 'passengers'].filter(
            (name) => !(name in rows),
        ),
    ];
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections: Object.fromEntries(names.map((name) => [name, collectionOf(rows[name] ?? [])])),
    };
}

/** Waits for the transitions of the dialogs, which last 300 ms. */
async function settle(): Promise<void> {
    await flushPromises();
    await vi.advanceTimersByTimeAsync(400);
    await flushPromises();
}

async function openSheet() {
    const open = ref(true);
    const page = defineComponent({
        setup: () => () =>
            h(AppControlBookingEditDialog, {
                open: open.value,
                bookingId: 'booking-1',
                'onUpdate:open': (value: boolean) => (open.value = value),
            }),
    });
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/', component: page },
            { path: '/elsewhere', component: { render: () => null } },
        ],
    });
    await router.push('/');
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
    await settle();
    return { open, router };
}

const sheet = () => document.querySelector<HTMLElement>('[aria-labelledby="booking-edit-title"]') as HTMLElement;
const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
/** Without the icons, whose names are text. */
function text(element: Element): string {
    const copy = element.cloneNode(true) as Element;
    copy.querySelectorAll('.q-icon').forEach((icon) => icon.remove());
    return copy.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}
const nameOf = (element: Element) => element.getAttribute('aria-label') ?? text(element);
const buttons = (root: ParentNode = document) => [...root.querySelectorAll<HTMLButtonElement>('button')];
const button = (name: string) => buttons().find((element) => nameOf(element) === name) as HTMLButtonElement;
const field = (label: string, root: ParentNode = document) =>
    root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;

async function press(name: string): Promise<void> {
    button(name).click();
    await settle();
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
}

async function chooseTripAt(time: string): Promise<void> {
    field('Sortie').click();
    await settle();
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    options.find((option) => text(option).includes(time))?.click();
    await settle();
}

const NAME = 'Nom du contact';

describe('AppControlBookingEditDialog', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-06-15T14:50:00Z') });
        useData();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('starts with the status, the trip and the check-in, which can take part of the group', async () => {
        await openSheet();

        const summary = document.querySelector('[aria-labelledby="booking-summary-name"]') as Element;
        expect([...summary.children].map(text)).toEqual([
            'Marie',
            '15 juin 2026, 11 h · RabaskaEmbarquement',
            'Réservation confirmée',
            '0 présent sur 3',
            'Embarquer Marie (3)',
        ]);

        await press('Embarquer Marie (3)');
        document.querySelectorAll<HTMLElement>('[role="checkbox"]')[2].click();
        await settle();
        await press('Embarquer (2)');

        expect(text(sheet())).toContain('2 présents sur 3');
        expect(button('Embarquer Luc')).toBeDefined();

        // Someone else boards the last one.
        collections().passengers.value.insert(passenger('t3', 'Luc'));
        await settle();
        expect(text(sheet())).toContain('3 présents sur 3');
        expect(button('Embarquer Luc')).toBeUndefined();
    });

    describe('while « Qui est présent ? » is open', () => {
        const rows = () =>
            [...document.querySelectorAll<HTMLElement>('[aria-labelledby="ticket-select-title"] [role="checkbox"]')].map(
                (row) => [
                    text(row).replace(' · Adulte', ''),
                    row.getAttribute('aria-checked'),
                    row.getAttribute('aria-disabled') === 'true',
                ],
            );
        const status = () => text(document.querySelector('[aria-labelledby="ticket-select-title"] [role="status"]')!);

        async function openGuestList(): Promise<void> {
            useData({
                booking_tickets: [ticket('t1', 'Marie'), ticket('t2', 'Zoé'), ticket('t3', 'Luc')],
            });
            await openSheet();
            await press('Embarquer Marie (3)');
        }

        it('keeps in place whoever boards on another device, and what is ticked', async () => {
            await openGuestList();
            document.querySelectorAll<HTMLElement>('[role="checkbox"]')[2].click();
            await settle();
            expect(status()).toBe('');

            collections().passengers.value.insert(passenger('t1', 'Marie'));
            await settle();

            expect(rows()).toEqual([
                ['Marie · Déjà à bord', 'false', true],
                ['Zoé', 'true', false],
                ['Luc', 'false', false],
            ]);
            expect(status()).toContain('Marie · Adulte · Déjà à bord');

            await press('Embarquer (1)');
            expect(collections().passengers.value.toArray.map((row) => row.booking_ticket_id).sort()).toEqual(['t1', 't2']);
        });

        it('does not tick again someone who was taken off the manifest', async () => {
            await openGuestList();
            collections().passengers.value.insert(passenger('t1', 'Marie'));
            await settle();
            collections().passengers.value.delete('passenger-t1');
            await settle();
            expect(rows()[0]).toEqual(['Marie', 'false', false]);

            document.querySelectorAll<HTMLElement>('[role="checkbox"]')[0].click();
            await settle();
            await press('Embarquer (3)');
            expect(collections().passengers.value.size).toBe(3);
        });

        it('says when nobody is left, and keeps the focus in the dialog', async () => {
            await openGuestList();
            button('Embarquer (3)').focus();
            for (const id of ['t1', 't2', 't3']) {
                collections().passengers.value.insert(passenger(id, id));
            }
            await settle();

            expect(status()).toBe('Il ne reste personne à embarquer.');
            expect(button('Embarquer (0)').disabled).toBe(true);
            expect(nameOf(document.activeElement as Element)).toBe('Annuler');
        });

        it.each([
            ['its ticket was removed', () => collections().booking_tickets.value.delete('t1'), 1],
            [
                'the booking was moved to another trip',
                () => collections().bookings.value.update('booking-1', (row: Row) => void (row.trip_id = 'trip-2')),
                3,
            ],
        ])('leaves out a guest when %s', async (_change, change, count) => {
            await openGuestList();
            change();
            await settle();

            expect(rows().filter(([name]) => String(name).endsWith("N'est plus sur la liste"))).toHaveLength(count);
            expect(button(`Embarquer (${3 - count})`)).toBeDefined();
        });

        describe('and the device saves the boarding slowly', () => {
            const isListOpen = () => document.querySelector('[aria-labelledby="ticket-select-title"]') !== null;

            /** Boards Zoé and Luc, until the device answers. */
            async function boardTwo() {
                let answer!: (error?: Error) => void;
                saveAction.mockReturnValueOnce(
                    new Promise((resolve, reject) => (answer = (error) => (error ? reject(error) : resolve()))),
                );
                await openGuestList();
                document.querySelectorAll<HTMLElement>('[role="checkbox"]')[0]!.click();
                await settle();
                button('Embarquer (2)').focus();
                await press('Embarquer (2)');

                return async (error?: Error) => {
                    answer(error);
                    await settle();
                };
            }

            it('stays as it is, whatever is pressed, then closes', async () => {
                const answer = await boardTwo();
                pressEscape();
                await press('Annuler');
                await press('Embarquer (2)');

                // They show on board behind it, and stay ticked here.
                expect(collections().passengers.value.size).toBe(2);
                expect(rows().map(([, isTicked]) => isTicked)).toEqual(['false', 'true', 'true']);
                expect(question()).toBeNull();

                await answer();
                expect(isListOpen()).toBe(false);
                expect(collections().passengers.value.size).toBe(2);
                expect([...document.querySelectorAll('.q-notification__message')].map(text)).toEqual(['Client embarqué.']);
            });

            it('keeps who was ticked when the device refuses it, and boards them at the next try', async () => {
                const answer = await boardTwo();
                await answer(new Error('disk full'));

                expect(isListOpen()).toBe(true);
                expect(collections().passengers.value.size).toBe(0);
                expect(rows()).toEqual([
                    ['Marie', 'false', false],
                    ['Zoé', 'true', false],
                    ['Luc', 'true', false],
                ]);
                expect(document.activeElement).toBe(button('Embarquer (2)'));

                await press('Embarquer (2)');
                expect(isListOpen()).toBe(false);
                expect(collections().passengers.value.size).toBe(2);
            });
            // The notices stay on screen for the next test otherwise.
            afterEach(() => vi.advanceTimersByTimeAsync(10_000));
        });

        it.each([
            { answer: 'saved it', error: undefined, path: '/elsewhere' },
            { answer: 'refused it', error: new Error('disk full'), path: '/' },
        ])('makes Back wait until the device $answer', async ({ error, path }) => {
            let answer!: () => void;
            saveAction.mockReturnValueOnce(
                new Promise((resolve, reject) => (answer = () => (error ? reject(error) : resolve()))),
            );
            useData({ booking_tickets: [ticket('t1', 'Marie'), ticket('t2', 'Zoé')] });
            const { router } = await openSheet();
            await press('Embarquer Marie (2)');
            await press('Embarquer (2)');
            void router.push('/elsewhere');
            await settle();
            expect(router.currentRoute.value.path).toBe('/');
            expect(question()).toBeNull();

            answer();
            await settle();
            expect(router.currentRoute.value.path).toBe(path);
            expect(question() !== null).toBe(error !== undefined);
            await vi.advanceTimersByTimeAsync(10_000);
        });

        it('boards everyone once after a double click', async () => {
            await openGuestList();
            const confirm = button('Embarquer (3)');
            confirm.click();
            await flushPromises();
            confirm.click();
            await settle();

            expect(collections().passengers.value.size).toBe(3);
            expect([...document.querySelectorAll('.q-notification__message')].map(text)).toEqual(['Client embarqué.']);
        });
    });

    describe('for a trip of another day', () => {
        /** 23:30 on June 14 in Toronto: the trip of June 15 is tomorrow there, and today in UTC. */
        const DAY_BEFORE = '2026-06-15T03:30:00Z';
        const isMainAction = (element: Element) => element.classList.contains('bg-primary');

        it.each([
            ['tomorrow', DAY_BEFORE],
            ['yesterday', '2026-06-16T04:10:00Z'],
        ])('shows the date (%s) before a group boards, with the focus on the safe button', async (_day, now) => {
            vi.setSystemTime(now);
            await openSheet();
            expect(isMainAction(button('Embarquer Marie (3)'))).toBe(false);

            await press('Embarquer Marie (3)');
            const dialog = document.querySelector('[aria-labelledby="ticket-select-title"]') as HTMLElement;
            const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '') as Element;
            expect(text(description)).toContain('lundi 15 juin 2026, 11 h');
            expect(nameOf(document.activeElement as Element)).toBe('Annuler');

            await press('Embarquer (3)');
            expect(collections().passengers.value.size).toBe(3);
        });

        it('asks with the date before a single ticket boards', async () => {
            vi.setSystemTime(DAY_BEFORE);
            useData({ booking_tickets: [ticket('t3', 'Luc')] });
            await openSheet();

            await press('Embarquer Luc');
            expect(text(question() as Element)).toContain('Luc');
            expect(text(question() as Element)).toContain('lundi 15 juin 2026, 11 h');
            expect(nameOf(document.activeElement as Element)).toBe('Annuler');
            await press('Annuler');
            expect(collections().passengers.value.size).toBe(0);

            await press('Embarquer Luc');
            await press('Embarquer');
            expect(collections().passengers.value.size).toBe(1);
        });

        it('undoes a check-in without the date', async () => {
            vi.setSystemTime(DAY_BEFORE);
            useData({ passengers: [passenger('t1', 'Marie')] });
            await openSheet();

            await press("Annuler l'embarquement");
            expect(text(question() as Element)).not.toContain('15 juin');
        });
    });

    it('says that there is no ticket once they are loaded, not before', async () => {
        const { collection, finish } = loadingCollection([]);
        collections().booking_tickets.value = collection as never;
        await openSheet();
        expect(text(sheet())).not.toContain('Aucun billet sur cette réservation');

        finish();
        await settle();
        expect(text(sheet())).toContain('Aucun billet sur cette réservation');
    });

    it.each(['booking_tickets', 'passengers', 'voyages'])(
        'claims nothing about the booking before the %s are loaded',
        async (name) => {
            useData({ passengers: [passenger('t1', 'Marie')] });
            const { collection, finish } = loadingCollection(collections()[name].value.toArray as unknown as { id: string }[]);
            collections()[name].value = collection as never;
            await openSheet();
            expect(text(sheet())).not.toMatch(/Billets|présent|À venir|complète/);

            finish();
            await settle();
            expect(text(sheet())).toContain('Billets (3)');
            expect(text(sheet())).toContain('1 présent sur 3');
        },
    );

    it('boards a guest of today at once, from the main button', async () => {
        useData({ booking_tickets: [ticket('t3', 'Luc')] });
        await openSheet();
        expect(button('Embarquer Luc').classList.contains('bg-primary')).toBe(true);

        await press('Embarquer Luc');
        expect(question()).toBeNull();
        expect(collections().passengers.value.size).toBe(1);
    });

    it('says what to do about what the check-in blocks', async () => {
        useData({ passengers: [passenger('t1', 'Marie')] });
        await openSheet();

        const describedText = (element: Element) =>
            text(document.getElementById(element.getAttribute('aria-describedby') ?? '') as Element);

        expect(field('Sortie').disabled).toBe(true);
        expect(describedText(field('Sortie'))).toBe("Annulez l'embarquement pour changer de sortie.");
        for (const name of ['Retirer le billet de Luc', 'Ajouter un billet']) {
            expect(button(name).disabled).toBe(true);
            expect(describedText(button(name))).toBe("Annulez l'embarquement pour ajouter ou retirer un billet.");
        }
        expect(button("Annuler l'embarquement").disabled).toBe(false);
    });

    it('counts a guest whom two devices boarded once, and takes off both boardings', async () => {
        useData({ passengers: [passenger('t1', 'Marie'), { ...passenger('t1', 'Marie Roy'), id: 'from-another-device' }] });
        await openSheet();
        expect(text(sheet())).toContain('1 présent sur 3');

        await press("Annuler l'embarquement");
        expect(text(question() as Element)).toContain('Cette personne ne sera plus comptée comme présente.');
        buttons(question() as Element).find((element) => nameOf(element) === "Annuler l'embarquement")?.click();
        await settle();
        expect(collections().passengers.value.size).toBe(0);
        expect(text(sheet())).toContain('0 présent sur 3');
    });

    it('leaves the check-in of an arrived departure as it is, like its card', async () => {
        useData({
            passengers: [passenger('t1', 'Marie')],
            voyages: [{ id: 'voyage-1', program_id: 'program-1', trip_id: 'trip-1', status: 'completed' }],
        });
        await openSheet();

        expect(text(sheet())).toContain('1 présent sur 3 · 2 absents');
        expect(button("Annuler l'embarquement")).toBeUndefined();
        expect(text(sheet())).toContain("annulez d'abord son arrivée dans « Voyages »");
    });

    it('says who was on board when the trip was cancelled, instead of who is present', async () => {
        useData({
            passengers: [passenger('t1', 'Marie')],
            voyages: [{ id: 'voyage-1', program_id: 'program-1', trip_id: 'trip-1', status: 'cancelled' }],
        });
        await openSheet();

        expect(text(sheet())).toContain('1 était à bord · 2 billets');
        expect(text(sheet())).not.toMatch(/présents? sur/);
    });

    it('locks a booking cancelled with its trip: the server refuses to change it', async () => {
        useData({
            bookings: [
                {
                    id: 'booking-1',
                    program_id: 'program-1',
                    trip_id: 'trip-1',
                    contact_name: 'Marie',
                    contact_email: null,
                    contact_phone: null,
                    deleted_at: '2026-06-15T14:00:00Z',
                    cancelled_by_voyage_id: 'voyage-1',
                },
            ],
            voyages: [{ id: 'voyage-1', program_id: 'program-1', trip_id: 'trip-1', status: 'cancelled' }],
        });
        await openSheet();

        expect(text(sheet())).toContain('Réservation annulée');
        expect(field('Sortie').disabled).toBe(true);
        expect(button('Enregistrer les modifications').disabled).toBe(true);
        expect(text(sheet())).toContain('Rétablissez la sortie pour modifier cette réservation.');
    });

    describe('when it closes during a save', () => {
        const nameSaved = () => collections().bookings.value.toArray[0].contact_name;

        /** The device takes its time, and the sheet is closed meanwhile. */
        async function closeDuringSave(close: (sheet: Awaited<ReturnType<typeof openSheet>>) => unknown) {
            const opened = await openSheet();
            await type(field(NAME), 'Zoé');
            let finish!: { save: () => void; refuse: (reason: Error) => void };
            saveAction.mockImplementationOnce(
                () => new Promise<void>((save, refuse) => (finish = { save, refuse })),
            );
            await press('Enregistrer les modifications');
            await close(opened);
            await settle();
            expect(question()).toBeNull();
            expect(field(NAME).value).toBe('Zoé');

            return { ...opened, finish };
        }

        it.each([
            { way: 'its button', close: () => press('Fermer') },
            { way: 'another page', close: ({ router }: Awaited<ReturnType<typeof openSheet>>) => void router.push('/elsewhere') },
        ])('waits for the end of the save, then closes without a question: $way', async ({ close }) => {
            const { finish } = await closeDuringSave(close);
            finish.save();
            await settle();

            expect(nameSaved()).toBe('Zoé');
            expect(question()).toBeNull();
            expect(sheet()).toBeNull();
        });

        it('stays open and asks when the device refuses the save', async () => {
            const { open, finish } = await closeDuringSave(() => press('Fermer'));
            finish.refuse(new Error('Disk full'));
            await settle();

            expect(nameSaved()).toBe('Marie');
            expect(text(question() as Element)).toContain('Abandonner les modifications ?');
            await press('Continuer la modification');
            expect(open.value).toBe(true);
            expect(field(NAME).value).toBe('Zoé');
        });
    });

    describe('what the booking allows', () => {
        const BOOKING = {
            id: 'booking-1',
            program_id: 'program-1',
            trip_id: 'trip-1',
            contact_name: 'Marie',
            contact_email: 'marie@example.com',
            contact_phone: null,
            deleted_at: null as string | null,
            confirmation_expires_at: null as string | null,
        };
        const cancelled = { ...BOOKING, deleted_at: '2026-06-15T14:00:00Z' };
        const voyages = (status: string) => [
            { id: 'voyage-1', program_id: 'program-1', trip_id: 'trip-1', status },
        ];
        const seats = (capacity: number) => [
            { id: 'product-1', name: 'Rabaska', boat_type_id: null, water_route_id: 'route-1', capacity },
        ];
        const reasonOf = (id: string) => {
            const reason = document.getElementById(id);
            return reason === null ? null : text(reason);
        };
        const CANCEL = 'Annuler la réservation';
        const DELETE = 'Supprimer';
        const RESTORE = 'Rétablir la réservation';
        const CONFIRM = 'Confirmer la réservation';
        const offered = () => [CANCEL, DELETE, RESTORE, CONFIRM].filter((name) => button(name) !== undefined);
        const LEFT = 'Le bateau est parti : la réservation ne peut plus être annulée.';
        const locks = () => ({
            cancel: reasonOf('booking-cancel-blocked'),
            trip: reasonOf('booking-trip-lock'),
            save: reasonOf('booking-save-lock'),
            tickets: reasonOf('booking-tickets-lock'),
            add: reasonOf('booking-add-ticket-blocked'),
        });
        const NO_LOCK = { cancel: null, trip: null, save: null, tickets: null, add: null };
        const CANCELLED_LOCKS = {
            ...NO_LOCK,
            save: 'Pour enregistrer, choisissez une autre sortie ou rétablissez la réservation.',
            tickets: 'Rétablissez la réservation pour changer ses billets.',
        };
        const WITH_TRIP = 'Rétablissez la sortie pour modifier cette réservation.';

        it.each<[string, Data, string[], ReturnType<typeof locks>]>([
            ['still expected', {}, [CANCEL], NO_LOCK],
            ['without a departure yet', { voyages: [] }, [CANCEL], NO_LOCK],
            ['on hold', { bookings: [{ ...BOOKING, confirmation_expires_at: '2026-06-15T14:55:00Z' }] }, [CANCEL, CONFIRM], NO_LOCK],
            ['not confirmed in time', { bookings: [{ ...BOOKING, confirmation_expires_at: '2026-06-15T14:00:00Z' }] }, [CANCEL, CONFIRM], NO_LOCK],
            ['without a ticket', { booking_tickets: [] }, [DELETE], NO_LOCK],
            ['without a ticket, on the water', { booking_tickets: [], voyages: voyages('underway') }, [DELETE], NO_LOCK],
            ['cancelled', { bookings: [cancelled] }, [RESTORE], CANCELLED_LOCKS],
            ['cancelled, on the water', { bookings: [cancelled], voyages: voyages('underway') }, [RESTORE], CANCELLED_LOCKS],
            ['cancelled, on a full trip', { bookings: [cancelled], products: seats(2) }, [], CANCELLED_LOCKS],
            [
                'cancelled with its trip',
                { bookings: [{ ...cancelled, cancelled_by_voyage_id: 'voyage-1' }], voyages: voyages('cancelled') },
                [],
                { ...NO_LOCK, trip: WITH_TRIP, save: WITH_TRIP, tickets: WITH_TRIP },
            ],
            [
                'on board',
                { passengers: [passenger('t1', 'Marie')] },
                [],
                {
                    ...NO_LOCK,
                    cancel: "Annulez l'embarquement pour annuler la réservation.",
                    trip: "Annulez l'embarquement pour changer de sortie.",
                    tickets: "Annulez l'embarquement pour ajouter ou retirer un billet.",
                },
            ],
            [
                'on board of a departure that arrived',
                { passengers: [passenger('t1', 'Marie')], voyages: voyages('completed') },
                [],
                {
                    ...NO_LOCK,
                    cancel: LEFT,
                    trip: "Annulez l'embarquement pour changer de sortie. Cette sortie est terminée : annulez d'abord son arrivée dans « Voyages ».",
                    tickets:
                        "Annulez l'embarquement pour ajouter ou retirer un billet. Cette sortie est terminée : annulez d'abord son arrivée dans « Voyages ».",
                },
            ],
            ['absent, on the water', { voyages: voyages('underway') }, [], { ...NO_LOCK, cancel: LEFT }],
            ['absent, back', { voyages: voyages('completed') }, [], { ...NO_LOCK, cancel: LEFT }],
            [
                'of a cancelled trip, not cancelled with it yet',
                { voyages: voyages('cancelled') },
                [],
                { ...NO_LOCK, cancel: 'La sortie est annulée : ses réservations le sont avec elle.' },
            ],
            ['on a full trip', { products: seats(3) }, [CANCEL], { ...NO_LOCK, add: 'Cette sortie est complète.' }],
        ])('%s', async (_state, data, actions, reasons) => {
            useData(data);
            await openSheet();

            expect(offered()).toEqual(actions);
            expect(locks()).toEqual(reasons);
        });

        it('keeps the last ticket of an absent guest: without it, the booking would be cancelled', async () => {
            useData({ booking_tickets: [ticket('t3', 'Luc')], voyages: voyages('underway') });
            await openSheet();

            const remove = button('Retirer le billet de Luc');
            expect(remove.disabled).toBe(true);
            expect(reasonOf(remove.getAttribute('aria-describedby') ?? '')).toBe(LEFT);
        });

        const answer = async (name: string) => {
            buttons(question() as Element).find((element) => nameOf(element) === name)?.click();
            await settle();
        };
        const notices = () => [...document.querySelectorAll('.q-notification__message')].map(text);
        const deletedAt = () => collections().bookings.value.toArray[0].deleted_at;

        it.each([
            ['the trip left', () => collections().voyages.value.update('voyage-1', (row) => void (row.status = 'underway')), LEFT],
            [
                'a guest boarded',
                () => collections().passengers.value.insert(passenger('t1', 'Marie')),
                "Annulez l'embarquement pour annuler la réservation.",
            ],
        ])('cancels nothing when %s while the question was open', async (_change, change, reason) => {
            await openSheet();
            button(CANCEL).focus();
            await press(CANCEL);
            change();
            await settle();
            await answer(CANCEL);

            expect(deletedAt()).toBeNull();
            expect(notices()).toContain(reason);
            // The button that opened the question is gone.
            expect(document.activeElement?.id).toBe('booking-details-title');
        });

        it('keeps the time of a cancellation made meanwhile, by the guest or another device', async () => {
            await openSheet();
            await press(CANCEL);
            collections().bookings.value.update('booking-1', (row) => void (row.deleted_at = '2026-06-15T14:49:00Z'));
            await settle();
            await answer(CANCEL);

            expect(deletedAt()).toBe('2026-06-15T14:49:00Z');
            expect(notices()).toContain('Cette réservation est déjà annulée.');
        });

        it('deletes nothing when another device added a ticket while the question was open', async () => {
            useData({ booking_tickets: [] });
            await openSheet();
            await press(DELETE);
            collections().booking_tickets.value.insert(ticket('t1', 'Marie'));
            await settle();
            await answer(DELETE);

            expect(deletedAt()).toBeNull();
            expect(notices()).toContain('Cette réservation a des billets : annulez-la au lieu de la supprimer.');
        });
    });

    describe('when staff remove a ticket', () => {
        const tickets = () => collections().booking_tickets.value;
        const isCancelled = () => collections().bookings.value.toArray[0].deleted_at !== null;
        const allNotices = () => [...document.querySelectorAll<HTMLElement>('.q-notification')];
        /** Quasar keeps those of the earlier tests on the page. */
        let oldNotices: HTMLElement[] = [];
        // Else a notice with the text of an old one only adds a number to it.
        beforeAll(() => Notify.setDefaults({ group: false }));
        const newNotices = () =>
            allNotices()
                .filter((notice) => !oldNotices.includes(notice))
                .map((notice) => [
                    notice.classList.contains('bg-negative') ? 'error' : 'success',
                    text(notice.querySelector('.q-notification__message') as Element),
                ]);

        async function askToRemove(name: string): Promise<void> {
            oldNotices = allNotices();
            await openSheet();
            await press(`Retirer le billet de ${name}`);
        }

        /** In the question: the sheet has a button of the same name. */
        async function answer(name: string): Promise<void> {
            buttons(question() as Element).find((element) => nameOf(element) === name)?.click();
            await settle();
        }

        it('says that it is removed', async () => {
            await askToRemove('Luc');
            await answer('Retirer le billet');

            expect(tickets().has('t3')).toBe(false);
            expect(newNotices()).toEqual([['success', 'Billet retiré.']]);
        });

        it('gives the focus to the title of the tickets, not to a button of the next one', async () => {
            useData({ booking_tickets: [ticket('t1', 'Marie'), ticket('t3', 'Luc')] });
            await openSheet();
            button('Retirer le billet de Marie').focus();
            await press('Retirer le billet de Marie');
            await answer('Retirer le billet');

            expect(tickets().has('t1')).toBe(false);
            expect(document.activeElement?.id).toBe('booking-tickets-title');
        });

        it('says that the booking is cancelled with its last ticket', async () => {
            useData({ booking_tickets: [ticket('t3', 'Luc')] });
            await askToRemove('Luc');
            await answer('Annuler la réservation');

            expect(isCancelled()).toBe(true);
            expect(newNotices()).toEqual([['success', 'Réservation annulée.']]);
        });

        it.each([
            ['the ticket', [ticket('t1', 'Marie'), ticket('t3', 'Luc')], 'booking_tickets', 'delete', 'Retirer le billet'],
            ['the booking', [ticket('t3', 'Luc')], 'bookings', 'update', 'Annuler la réservation'],
        ] as const)('shows the error when the write of %s fails', async (_row, rows, name, write, confirm) => {
            useData({ booking_tickets: [...rows] });
            await askToRemove('Luc');
            vi.spyOn(collections()[name].value, write).mockImplementation(() => {
                throw new Error('Disk full');
            });
            await answer(confirm);

            expect(newNotices()).toEqual([['error', 'Une erreur est survenue. Veuillez réessayer.']]);
            expect(tickets().has('t3')).toBe(true);
        });

        it('says that another device already removed it', async () => {
            await askToRemove('Luc');
            tickets().delete('t3');
            await settle();
            await answer('Retirer le billet');

            expect(newNotices()).toEqual([['error', "Ce billet n'est plus dans la réservation."]]);
            expect(tickets().size).toBe(2);
        });

        it('says why not when another device boarded the guests meanwhile', async () => {
            await askToRemove('Luc');
            collections().passengers.value.insert(passenger('t3', 'Luc'));
            await settle();
            await answer('Retirer le billet');

            expect(newNotices()).toEqual([
                ['error', "Annulez l'embarquement pour ajouter ou retirer un billet."],
            ]);
            expect(tickets().has('t3')).toBe(true);
        });

        it('asks again when it became the last one, which cancels the booking', async () => {
            await askToRemove('Luc');
            tickets().delete('t1');
            tickets().delete('t2');
            await settle();
            await answer('Retirer le billet');

            expect(isCancelled()).toBe(false);
            expect(text(question() as Element)).toContain('Toute la réservation sera annulée.');
            await answer('Annuler la réservation');
            expect(isCancelled()).toBe(true);
        });

        it('asks again when it is no longer the last one', async () => {
            useData({ booking_tickets: [ticket('t3', 'Luc')] });
            await askToRemove('Luc');
            tickets().insert(ticket('t4', 'Zoé'));
            await settle();
            await answer('Annuler la réservation');

            expect(isCancelled()).toBe(false);
            await answer('Retirer le billet');
            expect(isCancelled()).toBe(false);
            expect(tickets().toArray.map(({ id }) => id)).toEqual(['t4']);
        });
    });

    it('names every button, and numbers the tickets that share a name', async () => {
        await openSheet();

        expect(buttons(sheet()).filter((element) => nameOf(element) === '')).toEqual([]);
        expect(button('Fermer')).toBeDefined();
        expect(button('Retirer le billet de Marie (2/2)')).toBeDefined();
        expect(button('Modifier le billet de Luc')).toBeDefined();
    });

    it.each([
        ['the close button', () => button('Fermer').click()],
        [
            'Escape',
            () => ['keydown', 'keyup'].forEach((kind) => window.dispatchEvent(new KeyboardEvent(kind, { keyCode: 27 }))),
        ],
        ['a click outside', () => document.querySelector('.q-dialog__backdrop')?.dispatchEvent(new MouseEvent('mousedown'))],
    ])('asks before %s loses a change, and only then', async (_way, close) => {
        const { open } = await openSheet();

        await type(field(NAME), 'Marianne');
        close();
        await settle();
        expect(question()).not.toBeNull();

        await press('Continuer la modification');
        expect(open.value).toBe(true);
        expect(field(NAME).value).toBe('Marianne');

        close();
        await settle();
        await press('Abandonner');
        expect(open.value).toBe(false);

        open.value = true;
        await settle();
        await type(field(NAME), 'Marianne');
        await type(field(NAME), 'Marie');
        close();
        await settle();
        expect(question()).toBeNull();
        expect(open.value).toBe(false);
    });

    it('asks before another page loses a change', async () => {
        const { router } = await openSheet();
        await type(field(NAME), 'Marianne');

        void router.push('/elsewhere');
        await settle();
        await press('Continuer la modification');
        expect(router.currentRoute.value.path).toBe('/');
        expect(field(NAME).value).toBe('Marianne');

        void router.push('/elsewhere');
        await settle();
        await press('Abandonner');
        expect(router.currentRoute.value.path).toBe('/elsewhere');
    });

    it('follows a sync without losing what is being typed', async () => {
        const { open } = await openSheet();
        await type(field(NAME), 'Marianne');

        collections().bookings.value.update('booking-1', (draft) => {
            draft.contact_name = 'Marie L.';
            draft.contact_phone = '514 555-0100';
        });
        await settle();

        expect(field(NAME).value).toBe('Marianne');
        expect(field('Téléphone (facultatif)').value).toBe('514 555-0100');

        // The phone number came from the sync: only the name is a change.
        await type(field(NAME), 'Marie L.');
        await press('Fermer');
        expect(open.value).toBe(false);
    });

    it('refuses a phone number that is too short, with the focus on it', async () => {
        await openSheet();

        await type(field('Téléphone (facultatif)'), '1234');
        await press('Enregistrer les modifications');

        expect(text(sheet())).toContain("Entrez 10 chiffres, ou + et l'indicatif du pays.");
        expect(nameOf(document.activeElement as Element)).toBe('Téléphone (facultatif)');
    });

    it('says that the chosen trip was cancelled meanwhile, without its id, and goes to it', async () => {
        await openSheet();
        await chooseTripAt('14:00');

        collections().voyages.value.insert({ id: 'trip-2', program_id: 'program-1', trip_id: 'trip-2', status: 'cancelled' });
        await settle();
        await press('Enregistrer les modifications');

        expect(text(sheet())).toContain(fr.programsControlAdmin.tripUnavailable);
        expect(text(sheet())).not.toContain(fr.programsControl.capacityFull);
        expect(text(sheet())).not.toContain('trip-2');
        expect(nameOf(document.activeElement as Element)).toBe('Sortie');
        expect(collections().bookings.value.get('booking-1')).toMatchObject({ trip_id: 'trip-1' });
    });

    it('brings back the trip when someone boards on another device', async () => {
        await openSheet();
        await chooseTripAt('14:00');
        expect(text(sheet())).toContain('14:00 · Rabaska');

        collections().passengers.value.insert(passenger('t1', 'Marie'));
        await settle();

        expect(text(sheet())).not.toContain('14:00 · Rabaska');
        await press('Fermer');
        expect(question()).toBeNull();
    });

    it('adds a ticket without an email address, and asks before losing it', async () => {
        await openSheet();
        await press('Ajouter un billet');
        const dialog = () => document.querySelector('[aria-labelledby="booking-ticket-title"]') as HTMLElement;
        const submit = async () => {
            dialog().querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
            await settle();
        };

        await submit();
        expect(text(dialog())).toContain('Sélectionnez un type de billet.');

        await type(field('Nom', dialog()), 'Zoé');
        await press('Annuler');
        await press('Continuer la modification');
        expect(field('Nom', dialog()).value).toBe('Zoé');

        await type(field('Courriel (facultatif)', dialog()), '');
        field('Type de billet', dialog()).click();
        await settle();
        expect(text(document.querySelector('[role="option"]') as Element)).toMatch(/Adulte · 25,00/);
        document.querySelector<HTMLElement>('[role="option"]')?.click();
        await settle();
        await submit();

        expect(dialog()).toBeNull();
        expect(collections().booking_tickets.value.toArray).toContainEqual(
            expect.objectContaining({ name: 'Zoé', email: null, ticket_type_id: 'adult', booking_id: 'booking-1' }),
        );
        expect(text(sheet())).toContain('Billets (4)');
    });

    describe('on a trip of three seats', () => {
        const FULL = 'Cette sortie est complète.';
        const products = [
            { id: 'product-1', name: 'Rabaska', boat_type_id: null, water_route_id: 'route-1', capacity: 3 },
        ];
        const add = () => button('Ajouter un billet');

        it('says that no ticket can be added once it is full, and still removes one', async () => {
            useData({ products });
            await openSheet();

            expect(add().disabled).toBe(true);
            expect(text(document.getElementById(add().getAttribute('aria-describedby') ?? '') as Element)).toBe(FULL);
            expect(button('Retirer le billet de Luc').disabled).toBe(false);

            collections().booking_tickets.value.delete('t3');
            await settle();
            expect(add().disabled).toBe(false);
        });

        it('lets staff add a ticket that takes no seat, to a booking that was not confirmed in time', async () => {
            const [booking] = collections().bookings.value.toArray;
            useData({
                products,
                bookings: [
                    { ...booking, confirmation_expires_at: '2026-06-15T14:00:00Z' },
                    { ...booking, id: 'booking-2' },
                ],
                booking_tickets: [
                    ticket('t1', 'Marie'),
                    ...['t2', 't3', 't4'].map((id) => ticket(id, 'Luc', { booking_id: 'booking-2' })),
                ],
            });
            await openSheet();

            expect(add().disabled).toBe(false);
        });

        it('refuses the ticket when another device sold the last seat meanwhile, and keeps what is typed', async () => {
            useData({ products, booking_tickets: [ticket('t1', 'Marie'), ticket('t2', 'Marie')] });
            await openSheet();
            await press('Ajouter un billet');
            const dialog = () => document.querySelector('[aria-labelledby="booking-ticket-title"]') as HTMLElement;
            field('Type de billet', dialog()).click();
            await settle();
            document.querySelector<HTMLElement>('[role="option"]')?.click();
            await settle();
            await type(field('Nom', dialog()), 'Zoé');

            collections().booking_tickets.value.insert(ticket('t3', 'Luc'));
            await settle();
            dialog().querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
            await settle();

            expect(collections().booking_tickets.value.size).toBe(3);
            expect(field('Nom', dialog()).value).toBe('Zoé');
            expect([...document.querySelectorAll('.q-notification__message')].map(text)).toContain(FULL);
        });
    });

    it('warns outside the constraints of the chosen trip or with another ticket, and saves anyway', async () => {
        const trip = { program_id: 'program-1', product_id: 'product-1' };
        const constraints = { policy: 'custom', allowed_ticket_type_ids: ['adult'], min_per_booking: 1, max_per_booking: 2 };
        useData({
            trips: [
                { ...trip, id: 'trip-1', scheduled_departure_at: '2026-06-15T15:00:00Z', ticket_setup: null },
                {
                    ...trip,
                    id: 'trip-2',
                    scheduled_departure_at: '2026-06-15T18:00:00Z',
                    ticket_setup: JSON.stringify(constraints),
                },
            ],
            booking_tickets: [ticket('t1', 'Marie'), ticket('t2', 'Marie')],
        });
        await openSheet();
        field('Sortie').click();
        await settle();
        document.querySelectorAll<HTMLElement>('[role="option"]')[1].click();
        await settle();
        expect(text(sheet())).not.toContain('Hors des contraintes');

        await press('Ajouter un billet');
        const dialog = () => document.querySelector('[aria-labelledby="booking-ticket-title"]') as HTMLElement;
        field('Type de billet', dialog()).click();
        await settle();
        document.querySelector<HTMLElement>('[role="option"]')?.click();
        await settle();
        expect(text(dialog())).toContain('Maximum de billets par réservation : 2.');
        dialog().querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
        await settle();

        expect(collections().booking_tickets.value.size).toBe(3);
        expect(text(sheet())).toContain('Hors des contraintes de cette sortie. Vous pouvez continuer quand même.');

        sheet().querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
        await settle();
        expect(collections().bookings.value.get('booking-1')).toMatchObject({ trip_id: 'trip-2' });
    });

    it('edits and removes a ticket that has no email address', async () => {
        await openSheet();
        await press('Modifier le billet de Luc');
        const dialog = document.querySelector('[aria-labelledby="booking-ticket-title"]') as HTMLElement;
        await type(field('Nom', dialog), 'Lucie');
        dialog.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
        await settle();
        expect(collections().booking_tickets.value.get('t3')).toMatchObject({ name: 'Lucie', email: null });

        await press('Retirer le billet de Lucie');
        expect(question()?.textContent).toContain('Lucie');
        [...(question() as HTMLElement).querySelectorAll('button')].at(-1)?.click();
        await settle();
        expect(collections().booking_tickets.value.has('t3')).toBe(false);
        expect(document.activeElement).not.toBe(document.body);
    });

    it('saves only what was typed on a ticket, and shows what another device changes meanwhile', async () => {
        await openSheet();
        await press('Modifier le billet de Luc');
        const dialog = document.querySelector('[aria-labelledby="booking-ticket-title"]') as HTMLElement;
        const tickets = collections().booking_tickets.value;
        await type(field('Courriel (facultatif)', dialog), 'luc@example.com');

        tickets.update('t3', (draft) => {
            draft.name = 'Lucas';
        });
        await settle();
        expect(field('Nom', dialog).value).toBe('Lucas');
        expect(field('Courriel (facultatif)', dialog).value).toBe('luc@example.com');

        dialog.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
        await settle();
        expect(tickets.get('t3')).toMatchObject({ name: 'Lucas', email: 'luc@example.com' });
        expect(saveAction.mock.lastCall?.[0].map(({ changes }: { changes: Row }) => changes)).toEqual([
            { email: 'luc@example.com' },
        ]);
    });
});
