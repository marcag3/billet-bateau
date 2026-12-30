import { enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppControlBookingCreatePage from '../../pages/AppControlBookingCreatePage.vue';
import fr from '../../utilities/locales/fr';
import { inSeatTurn } from '../../utilities/turn-queue';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, push: vi.fn(), notify: vi.fn() }));

vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' }, query: {} }),
    useRouter: () => ({ push: mocks.push }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));
vi.mock('quasar', async (importOriginal) => {
    const quasar = await importOriginal<typeof import('quasar')>();
    return { ...quasar, useQuasar: () => ({ ...quasar.useQuasar(), notify: mocks.notify }) };
});

enableAutoUnmount(afterEach);

const program = { program_id: 'program-1' };
/** Of the day of `trip-1`. */
const MORNING = new Date('2026-06-15T12:00:00Z');
const TRIP_ROWS = {
    products: [{ ...program, id: 'product-1', name: 'Rabaska', capacity: 6 }],
    trips: [
        { ...program, id: 'trip-1', product_id: 'product-1', scheduled_departure_at: '2026-06-15T15:00:00Z' },
    ],
    ticket_types: [{ ...program, id: 'adult', title: 'Adulte' }],
};

async function openPage(questions: string[], rows: Record<string, (Record<string, unknown> & { id: string })[]> = {}) {
    const programs = localCollection([
        { id: 'program-1', timezone: 'America/Toronto', booking_questions: JSON.stringify(questions) },
    ]);
    const collectionOf = (name: string) => shallowRef(localCollection(rows[name] ?? []));
    const collections = {
        programs: shallowRef(programs),
        trips: collectionOf('trips'),
        products: collectionOf('products'),
        boat_types: collectionOf('boat_types'),
        water_routes: collectionOf('water_routes'),
        voyages: collectionOf('voyages'),
        ticket_types: collectionOf('ticket_types'),
        bookings: collectionOf('bookings'),
        booking_tickets: collectionOf('booking_tickets'),
        passengers: collectionOf('passengers'),
        voyage_boat: collectionOf('voyage_boat'),
        voyage_guide: collectionOf('voyage_guide'),
    };
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections,
    };
    const wrapper = mountPage(AppControlBookingCreatePage);
    await flushPromises();

    return {
        wrapper,
        collections,
        submit: () => wrapper.get('form').trigger('submit'),
        errors: () => wrapper.findAll('.q-field [role="alert"]').map((error) => error.text()),
        choose: async (label: string, value: string) => {
            wrapper
                .findAllComponents({ name: 'QSelect' })
                .find((select) => select.props('label') === label)
                ?.vm.$emit('update:modelValue', value);
            await flushPromises();
        },
        offeredTrips: () =>
            wrapper
                .findAllComponents({ name: 'QSelect' })
                .find((select) => select.props('label') === 'Sortie')!
                .props('options')!
                .map(({ value }: { value: string }) => value)
                .sort(),
        answer: (question: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${question}"]`),
        syncQuestions: async (next: string[]) => {
            programs.update('program-1', (program) => {
                program.booking_questions = JSON.stringify(next);
            });
            await flushPromises();
        },
    };
}

/** A page where everything is filled. */
async function openFilledPage(rows: Parameters<typeof openPage>[1] = TRIP_ROWS) {
    const page = await openPage([], rows);
    await page.choose('Sortie', 'trip-1');
    await page.choose('Type de billet', 'adult');
    await page.wrapper.get('input[aria-label="Nom du contact"]').setValue('Sam');

    return {
        ...page,
    };
}

const notices = () => mocks.notify.mock.calls.map(([{ type, message }]) => [type, message]);

describe('AppControlBookingCreatePage', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: MORNING });
        mocks.push.mockReset();
        mocks.notify.mockReset();
    });

    it('offers no trip of a day that is over, even when it never departed, and follows midnight at the program', async () => {
        const trip = (id: string, scheduled_departure_at: string | null) => ({ ...program, id, product_id: 'product-1', scheduled_departure_at });
        const { offeredTrips } = await openPage([], {
            ...TRIP_ROWS,
            trips: [
                // 23:59 on June 14, then midnight, in Toronto.
                trip('yesterday', '2026-06-15T03:59:00Z'),
                trip('this-night', '2026-06-15T04:00:00Z'),
                trip('tomorrow', '2026-06-16T15:00:00Z'),
                trip('without-a-date', null),
            ],
        });
        expect(offeredTrips()).toEqual(['this-night', 'tomorrow', 'without-a-date']);

        vi.setSystemTime('2026-06-16T04:00:00Z');
        vi.advanceTimersByTime(60_000);
        await flushPromises();
        expect(offeredTrips()).toEqual(['tomorrow', 'without-a-date']);
    });

    it('creates the booking with one notice, then opens its sheet', async () => {
        const { collections, submit } = await openFilledPage();

        await submit();
        await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());

        const [booking] = collections.bookings.value.toArray;
        expect(booking).toMatchObject({ trip_id: 'trip-1', contact_name: 'Sam' });
        expect(collections.booking_tickets.value.toArray).toMatchObject([
            { booking_id: booking.id, ticket_type_id: 'adult', name: 'Sam' },
        ]);
        expect(notices()).toEqual([['positive', 'Réservation créée.']]);
        expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                name: 'control.bookings.edit',
                params: expect.objectContaining({ bookingId: booking.id }),
            }),
        );
    });

    it('shows the errors of the questions with the one of a ticket type that is gone', async () => {
        const { collections, submit, errors, choose } = await openPage(['Savez-vous nager ?'], TRIP_ROWS);
        await choose('Type de billet', 'adult');
        collections.ticket_types.value.delete('adult');
        await flushPromises();

        await submit();
        await vi.waitFor(() => expect(errors()).toContain(fr.common.choiceGone));
        await vi.waitFor(() => expect(errors()).toHaveLength(4));
        expect(collections.bookings.value.size).toBe(0);
    });

    it.each(['bookings', 'booking_tickets'] as const)(
        'shows only the error when the write of %s fails, and a second try makes a single booking',
        async (name) => {
            const { wrapper, collections, submit } = await openFilledPage();
            const insert = vi.spyOn(collections[name].value, 'insert').mockImplementation(() => {
                throw new Error('Disk full');
            });

            await submit();

            await vi.waitFor(() => expect(notices()).toEqual([['negative', 'Une erreur est survenue. Veuillez réessayer.']]));
            await flushPromises();
            expect(mocks.push).not.toHaveBeenCalled();
            expect(collections.bookings.value.toArray).toEqual([]);
            expect(wrapper.get<HTMLInputElement>('input[aria-label="Nom du contact"]').element.value).toBe('Sam');

            insert.mockRestore();
            await submit();
            await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());

            expect(collections.bookings.value.toArray).toHaveLength(1);
            expect(collections.booking_tickets.value.toArray).toHaveLength(1);
        },
    );

    it('does not create the booking again when its sheet does not open', async () => {
        const { wrapper, collections, submit } = await openFilledPage();
        mocks.push.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await submit();
        await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
        await flushPromises();
        await submit();
        await vi.waitFor(() => expect(wrapper.text()).toContain('Sélectionnez une sortie.'));

        expect(notices()).toEqual([['positive', 'Réservation créée.']]);
        expect(collections.bookings.value.toArray).toHaveLength(1);
    });

    it('says everything that is missing, and goes to the first field in error', async () => {
        const { collections, submit, errors } = await openPage(['Allergies ?'], TRIP_ROWS);
        expect(errors()).toEqual([]);

        await submit();

        await vi.waitFor(() =>
            expect(errors()).toEqual([
                'Sélectionnez une sortie.',
                'Le nom du contact est requis.',
                'Cette réponse est requise.',
                'Sélectionnez un type de billet.',
            ]),
        );
        await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Sortie'));
        expect(collections.bookings.value.toArray).toEqual([]);
    });

    it('goes to the question when only its answer is missing', async () => {
        const { collections, choose, wrapper, submit, errors } = await openPage(['Allergies ?'], TRIP_ROWS);
        await choose('Sortie', 'trip-1');
        await choose('Type de billet', 'adult');
        await wrapper.get('input[aria-label="Nom du contact"]').setValue('Sam');

        await submit();

        await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Allergies ?'));
        expect(errors()).toEqual(['Cette réponse est requise.']);
        expect(collections.bookings.value.toArray).toEqual([]);
    });

    it('creates a single booking when the form is sent again before the sheet opens', async () => {
        const { collections, submit } = await openFilledPage();
        mocks.push.mockReturnValue(new Promise(() => {}));
        vi.useFakeTimers();

        for (let press = 0; press < 2; press += 1) {
            await submit();
            // The validation has a short timer.
            await vi.advanceTimersByTimeAsync(100);
        }

        expect(collections.bookings.value.toArray).toHaveLength(1);
        expect(notices()).toHaveLength(1);
    });

    it('refuses a trip that left while the form was filled', async () => {
        const { collections, submit, choose, errors } = await openFilledPage({
            ...TRIP_ROWS,
            trips: [TRIP_ROWS.trips[0], { ...TRIP_ROWS.trips[0], id: 'trip-2' }],
        });
        collections.voyages.value.insert({ ...program, id: 'trip-1', trip_id: 'trip-1', status: 'underway' });
        await flushPromises();

        const reason = "Cette sortie ne prend plus de réservations. Choisissez-en une autre.";
        expect(errors()).toEqual([reason]);
        await submit();
        await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Sortie'));
        expect(collections.bookings.value.toArray).toEqual([]);

        await choose('Sortie', 'trip-2');
        expect(errors()).toEqual([]);
        await submit();
        await vi.waitFor(() => expect(collections.bookings.value.toArray).toMatchObject([{ trip_id: 'trip-2' }]));
    });

    it('refuses a trip that is cancelled while the form waits for a boarding', async () => {
        const { collections, submit } = await openFilledPage();
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: MORNING });
        let finishBoarding!: () => void;
        const boarding = inSeatTurn(() => new Promise<void>((resolve) => (finishBoarding = resolve)));

        await submit();
        // The validation has a short timer.
        await vi.advanceTimersByTimeAsync(100);
        collections.voyages.value.insert({ ...program, id: 'trip-1', trip_id: 'trip-1', status: 'cancelled' });
        finishBoarding();
        await boarding;
        await vi.advanceTimersByTimeAsync(100);

        expect(notices()).toEqual([['negative', 'Cette sortie ne prend plus de réservations. Choisissez-en une autre.']]);
        expect(collections.bookings.value.toArray).toEqual([]);
    });

    describe('on a trip of one seat', () => {
        const FULL = 'Cette sortie est complète.';
        const booking = { ...program, id: 'booking-1', trip_id: 'trip-1', contact_name: 'Alex', deleted_at: null };
        const ticket = { id: 'ticket-1', booking_id: 'booking-1', name: 'Alex', released_at: null };
        const rows = { ...TRIP_ROWS, products: [{ ...TRIP_ROWS.products[0], capacity: 1 }] };
        const tripLabel = (wrapper: Awaited<ReturnType<typeof openPage>>['wrapper']) =>
            wrapper.findAllComponents({ name: 'QSelect' })[0].props('options')?.[0].label;

        it('says in the list that it is full, and why it cannot be chosen', async () => {
            const { wrapper, collections, submit, errors } = await openFilledPage({
                ...rows,
                bookings: [booking],
                booking_tickets: [ticket],
            });

            expect(tripLabel(wrapper)).toMatch(/ · Complet$/);
            expect(errors()).toEqual([FULL]);
            await submit();
            await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Sortie'));
            expect(collections.bookings.value.toArray).toHaveLength(1);
        });

        it.each([
            ['given away', {}, { released_at: '2026-06-15T14:55:00Z' }],
            ['of a booking that was not confirmed in time', { confirmation_expires_at: '2026-06-15T11:00:00Z' }, {}],
        ])('counts a seat %s as free', async (_case, bookingChange, ticketChange) => {
            const { wrapper, collections, submit } = await openFilledPage({
                ...rows,
                bookings: [{ ...booking, ...bookingChange }],
                booking_tickets: [{ ...ticket, ...ticketChange }],
            });

            expect(tripLabel(wrapper)).toMatch(/ · 1 place libre$/);
            await submit();
            await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
            expect(collections.bookings.value.toArray).toHaveLength(2);
        });

        it('does not call the trip full because of the booking being created', async () => {
            const { submit, errors } = await openFilledPage(rows);
            mocks.push.mockReturnValue(new Promise(() => {}));

            await submit();
            await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
            await flushPromises();

            expect(errors()).toEqual([]);
        });

        it('refuses when another device sells the last seat while the form is sent', async () => {
            const { collections, submit, errors } = await openFilledPage(rows);
            expect(errors()).toEqual([]);

            const sent = submit();
            collections.bookings.value.insert(booking);
            collections.booking_tickets.value.insert(ticket);
            await sent;

            await vi.waitFor(() => expect(errors()).toEqual([FULL]));
            await flushPromises();
            expect(collections.bookings.value.toArray).toHaveLength(1);
            expect(mocks.push).not.toHaveBeenCalled();
        });

        it('gives the last seat to the guest whose boarding started before the form was sent', async () => {
            const { collections, submit } = await openFilledPage(rows);
            vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: MORNING });
            let finishBoarding!: () => void;
            const isBoarding = new Promise<void>((resolve) => {
                finishBoarding = resolve;
            });
            const boarding = inSeatTurn(async () => {
                await isBoarding;
                collections.bookings.value.insert(booking);
                collections.booking_tickets.value.insert(ticket);
            });

            await submit();
            // The validation has a short timer.
            await vi.advanceTimersByTimeAsync(100);
            expect(notices()).toEqual([]);
            finishBoarding();
            await boarding;
            await vi.advanceTimersByTimeAsync(100);

            expect(notices()).toEqual([['negative', FULL]]);
            expect(collections.bookings.value.toArray).toHaveLength(1);
        });
    });

    it('keeps each answer with its question when a sync changes the questions', async () => {
        const { answer, syncQuestions } = await openPage(['Allergies ?', 'Savez-vous nager ?']);
        await answer('Allergies ?').setValue('Noix');
        await answer('Savez-vous nager ?').setValue('Oui');

        await syncQuestions(['Savez-vous nager ?', 'Langue ?', 'Allergies ?']);

        expect(answer('Allergies ?').element.value).toBe('Noix');
        expect(answer('Savez-vous nager ?').element.value).toBe('Oui');
        expect(answer('Langue ?').element.value).toBe('');
    });

    it('warns about a type that the trip does not allow, and still lets staff create the booking', async () => {
        const setup = { policy: 'custom', allowed_ticket_type_ids: ['child'], min_per_booking: 1 };
        const { wrapper, submit } = await openFilledPage({
            ...TRIP_ROWS,
            trips: [{ ...TRIP_ROWS.trips[0], ticket_setup: JSON.stringify(setup) }],
        });
        expect(wrapper.text()).toContain('Type de billet non permis : Adulte.');
        await submit();
        await vi.waitFor(() => expect(notices()).toEqual([['positive', 'Réservation créée.']]));
    });
});
