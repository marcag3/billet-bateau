import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, ref, shallowRef } from 'vue';
import type { useBookingAdminCrud } from '../../composables/useBookingAdminCrud';
import type { BookingTicketRowValues } from '../../models/bookings/bookings.validation';
import type { FormChanges } from '../../utilities/form-changes';
import { useControlBookingEditForm } from '../../composables/useControlBookingEditForm';
import { useManifest } from '../../composables/useManifest';
import { useTripCardLoader } from '../../composables/useTripCardRows';
import { LocalDataNotReadyError, writeLocally } from '../../powersync/local-writes';
import { inSeatTurn } from '../../utilities/turn-queue';
import { saveAction } from '../mocks/in-memory-transactor';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({
    /** The writes behind the mocks. */
    actualCrud: undefined as unknown as () => ReturnType<typeof useBookingAdminCrud>,
    context: {} as Record<string, unknown>,
    updateBooking: vi.fn(),
    restoreBooking: vi.fn(),
    updateTicketAnswers: vi.fn(),
    confirmBooking: vi.fn(),
    notify: vi.fn(),
    confirm: vi.fn(),
}));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'en-US' }, t: (key: string) => key }),
}));
vi.mock('quasar', async (importOriginal) => ({
    ...(await importOriginal<typeof import('quasar')>()),
    useQuasar: () => ({ notify: mocks.notify }),
}));
vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext(mocks.context),
}));
vi.mock('../../composables/useBookingAdminCrud', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../composables/useBookingAdminCrud')>();
    mocks.actualCrud = original.useBookingAdminCrud;
    const useBookingAdminCrud = () => ({
        ...original.useBookingAdminCrud(),
        updateBooking: mocks.updateBooking,
        restoreBooking: mocks.restoreBooking,
        updateTicketAnswers: mocks.updateTicketAnswers,
        confirmBooking: mocks.confirmBooking,
    });
    return { ...original, useBookingAdminCrud };
});
vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: mocks.confirm }),
}));

function collectionOf(rows: Record<string, unknown>[]) {
    return shallowRef(localCollection(rows));
}

function booking(id: string, tripId: string) {
    return {
        id,
        program_id: 'program-1',
        trip_id: tripId,
        contact_name: 'Alice',
        contact_email: 'alice@example.com',
        contact_phone: '+15145550100',
        deleted_at: null,
        cancelled_by_voyage_id: null,
    };
}

function ticket(id: string, bookingId: string) {
    return { id, booking_id: bookingId, name: 'Guest', custom_fields: null, released_at: null };
}

/** As the dialog does, once each of these fields was typed. */
function submitTicket(form: Awaited<ReturnType<typeof mountForm>>, values: BookingTicketRowValues): Promise<void> {
    return form.onSubmitTicket(values, values as FormChanges<BookingTicketRowValues>);
}

async function mountForm() {
    let form!: ReturnType<typeof useControlBookingEditForm>;
    mount(
        defineComponent({
            setup() {
                form = useControlBookingEditForm('booking-1', { onAnswersMissing: vi.fn(), onDeleted: vi.fn() });
                return () => null;
            },
        }),
    );
    await flushPromises();
    return form;
}

describe('useControlBookingEditForm', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Both trips are full: two seats, two tickets each.
        mocks.context = {
            activeProgramIdRef: ref('program-1'),
            collections: {
                programs: collectionOf([{ id: 'program-1', booking_questions: null }]),
                bookings: collectionOf([booking('booking-1', 'trip-1'), booking('booking-2', 'trip-2')]),
                booking_tickets: collectionOf([
                    ticket('ticket-1', 'booking-1'),
                    ticket('ticket-2', 'booking-1'),
                    ticket('ticket-3', 'booking-2'),
                    ticket('ticket-4', 'booking-2'),
                ]),
                trips: collectionOf(
                    ['trip-1', 'trip-2'].map((id) => ({
                        id,
                        program_id: 'program-1',
                        product_id: 'product-1',
                        scheduled_departure_at: null,
                    })),
                ),
                products: collectionOf([{ id: 'product-1', boat_type_id: null, water_route_id: null, capacity: 2 }]),
                boat_types: collectionOf([]),
                water_routes: collectionOf([]),
                voyages: collectionOf([]),
                voyage_boat: collectionOf([]),
                voyage_guide: collectionOf([]),
                passengers: collectionOf([]),
                ticket_types: collectionOf([]),
            },
        };
    });

    it('says which trips are full in the trip choice', async () => {
        const form = await mountForm();

        expect(form.tripOptions.value.map((option) => option.label)).toEqual([
            '— · — · seats.free',
            '— · — · seats.free',
        ]);
    });

    it('offers the past trip of the booking itself, but no other', async () => {
        const collections = mocks.context.collections as Record<string, unknown>;
        collections.trips = collectionOf(
            ['trip-1', 'trip-2'].map((id) => ({
                id,
                program_id: 'program-1',
                product_id: 'product-1',
                scheduled_departure_at: '2020-06-15T15:00:00Z',
            })),
        );
        const form = await mountForm();

        expect(form.tripOptions.value.map(({ value }) => value)).toEqual(['trip-1']);
        form.contactName.value = 'Alicia';
        await form.onSaveSubmit();
        expect(mocks.updateBooking).toHaveBeenCalledOnce();
    });

    it('saves a contact change on a full trip', async () => {
        const form = await mountForm();

        form.contactName.value = 'Alicia';
        await form.onSaveSubmit();

        expect(mocks.updateBooking).toHaveBeenCalledWith(
            expect.any(Function),
            'booking-1',
            { contact_name: 'Alicia' },
        );
    });

    it('keeps an old phone number that is too short, but refuses to change it to another one', async () => {
        const bookings = mocks.context.collections as Record<string, unknown>;
        bookings.bookings = collectionOf([{ ...booking('booking-1', 'trip-1'), contact_phone: '123' }]);
        const form = await mountForm();

        form.contactName.value = 'Alicia';
        await form.onSaveSubmit();
        expect(mocks.updateBooking).toHaveBeenCalledWith(
            expect.any(Function),
            'booking-1',
            { contact_name: 'Alicia' },
        );

        mocks.updateBooking.mockClear();
        form.contactPhone.value = '1234';
        await form.onSaveSubmit();
        expect(mocks.updateBooking).not.toHaveBeenCalled();
        expect(form.contactPhoneProps.value.errorMessage).toBe('publicBooking.contactPhoneInvalid');
    });

    it('has nothing left to save after a phone number and a name pasted with invisible marks', async () => {
        const { bookings } = mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>;
        mocks.updateBooking.mockImplementationOnce((_write: unknown, id: string, saved: { contact_phone: string; contact_name: string }) => {
            bookings.value.update(id, (draft) => {
                draft.contact_phone = saved.contact_phone;
                draft.contact_name = saved.contact_name;
            });
        });
        const form = await mountForm();

        form.contactPhone.value = '\u202A514 555-1234\u202C';
        form.contactName.value = '\u202AZoé\u202C Roy';
        expect(form.hasUnsavedChanges.value).toBe(true);
        await form.onSaveSubmit();
        await flushPromises();

        expect(mocks.updateBooking).toHaveBeenCalledWith(
            expect.any(Function),
            'booking-1',
            expect.objectContaining({ contact_phone: '514 555-1234', contact_name: 'Zoé Roy' }),
        );
        expect(form.contactName.value).toBe('Zoé Roy');
        expect(form.contactPhone.value).toBe('514 555-1234');
        expect(form.hasUnsavedChanges.value).toBe(false);
    });

    it('saves a booking whose email and phone were cleared', async () => {
        const form = await mountForm();

        form.contactEmail.value = '';
        form.contactPhone.value = '';
        await form.onSaveSubmit();

        expect(mocks.updateBooking).toHaveBeenCalledWith(
            expect.any(Function),
            'booking-1',
            expect.objectContaining({ contact_email: null, contact_phone: null }),
        );
    });

    it('refuses to move the booking to a full trip', async () => {
        const form = await mountForm();

        form.tripId.value = 'trip-2';
        await form.onSaveSubmit();

        expect(mocks.updateBooking).not.toHaveBeenCalled();
        expect(mocks.notify).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'programsControl.capacityFull' }),
        );
    });

    describe('when the chosen trip takes no more bookings', () => {
        const NOT_OFFERED = 'programsControlAdmin.tripUnavailable';
        const table = (name: string) =>
            (mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>)[name].value;
        const lastNotice = () => mocks.notify.mock.lastCall?.[0].message;
        const setVoyage = (tripId: string, status: string) =>
            table('voyages').insert({ id: tripId, program_id: 'program-1', trip_id: tripId, status });

        afterEach(() => vi.useRealTimers());

        /** With seats left on the other trip, which staff chose. */
        async function chooseTrip2() {
            table('bookings').delete('booking-2');
            const form = await mountForm();
            form.tripId.value = 'trip-2';
            await flushPromises();
            expect(form.tripBlockedReason.value).toBe('');
            return form;
        }

        it.each([
            { what: 'is cancelled', change: () => setVoyage('trip-2', 'cancelled') },
            { what: 'left', change: () => setVoyage('trip-2', 'underway') },
            { what: 'is deleted', change: () => table('trips').delete('trip-2') },
        ])('says so rather than that it is full: it $what', async ({ change }) => {
            const form = await chooseTrip2();
            change();
            await flushPromises();
            expect(form.tripBlockedReason.value).toBe(NOT_OFFERED);

            await form.onSaveSubmit();

            expect(mocks.updateBooking).not.toHaveBeenCalled();
            expect(lastNotice()).toBe(NOT_OFFERED);
        });

        it('refuses the move when it is cancelled while the save waits for a boarding', async () => {
            const form = await chooseTrip2();
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
            let finishBoarding!: () => void;
            const boarding = inSeatTurn(() => new Promise<void>((resolve) => (finishBoarding = resolve)));

            const saved = form.onSaveSubmit();
            // The validation has a short timer.
            await vi.advanceTimersByTimeAsync(100);
            expect(mocks.notify).not.toHaveBeenCalled();
            setVoyage('trip-2', 'cancelled');
            finishBoarding();
            await Promise.all([boarding, saved]);

            expect(mocks.updateBooking).not.toHaveBeenCalled();
            expect(lastNotice()).toBe(NOT_OFFERED);
        });

        it('says so for a cancelled booking whose own trip is gone from the device', async () => {
            table('bookings').update('booking-1', (draft) => {
                draft.deleted_at = '2026-06-15T12:00:00Z';
            });
            table('products').delete('product-1');
            const form = await mountForm();

            expect(form.canRestoreBooking.value).toBe(false);
            expect(form.restoreBlockedReason.value).toBe(NOT_OFFERED);
        });
    });

    it.each([
        { state: 'pending', delayMs: 60_000, seatsLeft: 0, confirms: true },
        { state: 'expired', delayMs: -60_000, seatsLeft: 2, confirms: true },
        { state: 'expired', delayMs: -60_000, seatsLeft: 1, confirms: false },
    ])('confirms a $state booking with $seatsLeft other seats left: $confirms', async ({ state, delayMs, seatsLeft, confirms }) => {
        const { bookings, booking_tickets: tickets } = mocks.context.collections as Record<
            string,
            ReturnType<typeof collectionOf>
        >;
        bookings.value.update('booking-1', (draft) => {
            draft.confirmation_expires_at = new Date(Date.now() + delayMs).toISOString();
        });
        // Other guests of the same trip, which has two seats.
        for (let index = seatsLeft; state === 'expired' && index < 2; index += 1) {
            bookings.value.insert(booking(`booking-other-${index}`, 'trip-1'));
            tickets.value.insert(ticket(`ticket-other-${index}`, `booking-other-${index}`));
        }
        const form = await mountForm();

        expect(form.status.value).toBe(state);
        await form.onConfirmBooking();

        expect(mocks.confirmBooking).toHaveBeenCalledTimes(confirms ? 1 : 0);
    });

    describe('when another device sells the last seats', () => {
        const table = (name: string) =>
            (mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>)[name].value;
        const sellOnTrip1 = () => {
            table('bookings').insert(booking('booking-late', 'trip-1'));
            table('booking_tickets').insert(ticket('ticket-late', 'booking-late'));
        };

        it('does not restore a booking whose seats were sold while the question was open', async () => {
            table('bookings').update('booking-1', (draft) => {
                draft.deleted_at = '2026-06-15T12:00:00Z';
            });
            const form = await mountForm();
            expect(form.canRestoreBooking.value).toBe(true);
            form.confirmRestoreBooking();
            sellOnTrip1();

            await mocks.confirm.mock.lastCall?.[0].onOk();

            expect(mocks.restoreBooking).not.toHaveBeenCalled();
            expect(mocks.notify.mock.lastCall?.[0].message).toBe('programsControl.capacityFull');
        });

        it('does not move a booking to seats that were sold after the page showed them free', async () => {
            table('bookings').update('booking-1', (draft) => {
                draft.trip_id = 'trip-2';
            });
            table('bookings').delete('booking-2');
            const form = await mountForm();
            form.tripId.value = 'trip-1';
            await flushPromises();
            expect(form.tripBlockedReason.value).toBe('');

            const saved = form.onSaveSubmit();
            sellOnTrip1();
            await saved;

            expect(mocks.updateBooking).not.toHaveBeenCalled();
            expect(mocks.notify.mock.lastCall?.[0].message).toBe('programsControl.capacityFull');
        });
    });

    it('moves and restores a cancelled booking as one change, that staff vouch for', async () => {
        mocks.updateBooking.mockImplementationOnce(mocks.actualCrud().updateBooking);
        const { bookings } = mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>;
        bookings.value.delete('booking-2');
        bookings.value.update('booking-1', (draft) => {
            Object.assign(draft, { deleted_at: '2026-06-15T12:00:00Z', cancelled_by: 'staff', confirmation_expires_at: '2026-06-15T12:00:00Z' });
        });
        const form = await mountForm();
        form.tripId.value = 'trip-2';
        await flushPromises();
        saveAction.mockClear();
        await form.onSaveSubmit();

        const changesOfBooking = saveAction.mock.lastCall![0].filter(({ key }) => key === 'booking-1');
        expect(changesOfBooking.map(({ changes }) => changes)).toEqual([
            { trip_id: 'trip-2', deleted_at: null, cancelled_by: null, confirmation_expires_at: null },
        ]);
    });

    describe('at the same time as a boarding on this device', () => {
        const table = (name: string) =>
            (mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>)[name].value;
        const notices = () => mocks.notify.mock.calls.map(([{ message }]) => message);
        const boarded = () => table('passengers').toArray.map(({ booking_ticket_id }) => booking_ticket_id);
        const BOARDED = 'programsControl.checkInSuccess';
        const FULL = 'programsControl.capacityFull';
        const newTicket = { ticketTypeId: 'adult', name: 'Lou', email: '', country: 'CA' };

        /** Boards a guest of trip 1, like the panel does. */
        function board(ticketId: string, bookingId: string, start: Promise<void> = Promise.resolve()) {
            const { loadCard } = useTripCardLoader(ref('program-1'));
            return useManifest().board({
                currentCard: () => start.then(() => loadCard('trip-1')),
                bookingId,
                tickets: [{ id: ticketId, name: 'Guest', booking_id: bookingId, ticket_type_id: null }],
            });
        }
        /** Kim gave her seat away, and takes one again when she boards. */
        const boardKim = () => board('ticket-kim', 'booking-kim');

        /** The boarding starts once the seats are counted, before the booking is written. */
        async function boardDuringWrite(act: () => Promise<unknown>, boardGuest: () => Promise<unknown>) {
            let boarding: Promise<unknown> | undefined;
            for (const write of [mocks.updateBooking, mocks.restoreBooking, mocks.confirmBooking]) {
                const actual = write.getMockImplementation()!;
                write.mockImplementation((...args: unknown[]) => {
                    boarding ??= boardGuest();
                    return actual(...args);
                });
            }
            await act();
            await boarding;
        }

        /** Both start in this order, before any of them has written. */
        async function together(...actions: (() => Promise<unknown>)[]) {
            await Promise.all(actions.map((action) => action()));
            await flushPromises();
        }

        beforeEach(() => {
            const { updateBooking, restoreBooking, confirmBooking } = mocks.actualCrud();
            mocks.updateBooking.mockImplementation(updateBooking);
            mocks.restoreBooking.mockImplementation(restoreBooking);
            mocks.confirmBooking.mockImplementation(confirmBooking);
            table('water_routes').insert({ id: 'route-1', name: 'Boucle' });
            table('products').update('product-1', (draft) => {
                draft.water_route_id = 'route-1';
            });
            // One of the two seats of trip 1 is free.
            table('booking_tickets').delete('ticket-2');
            table('voyages').insert({ id: 'trip-1', trip_id: 'trip-1', status: 'ready' });
            table('bookings').insert(booking('booking-kim', 'trip-1'));
            table('booking_tickets').insert({
                ...ticket('ticket-kim', 'booking-kim'),
                released_at: '2026-06-15T12:00:00Z',
            });
        });

        it('gives the last seat to the ticket added first', async () => {
            const form = await mountForm();

            await together(() => submitTicket(form, newTicket), boardKim);

            expect(table('booking_tickets').toArray.map(({ name }) => name)).toContain('Lou');
            expect(boarded()).toEqual([]);
            expect(notices()).toEqual(['programsControlAdmin.ticketAdded', FULL]);
        });

        it('gives the last seat to the guest who boards first', async () => {
            const form = await mountForm();

            await together(boardKim, () => submitTicket(form, newTicket));

            expect(table('booking_tickets').toArray.map(({ name }) => name)).not.toContain('Lou');
            expect(boarded()).toEqual(['ticket-kim']);
            expect(notices()).toEqual([BOARDED, FULL]);
        });

        /** Its only ticket was given away on trip 2: the trip 1 that it moves to has to give it a seat again. */
        async function moveToTrip1() {
            table('bookings').update('booking-1', (draft) => {
                draft.trip_id = 'trip-2';
            });
            table('booking_tickets').update('ticket-1', (draft) => {
                draft.released_at = '2026-06-15T12:00:00Z';
            });
            table('booking_tickets').insert(ticket('ticket-other', 'booking-other'));
            table('bookings').insert(booking('booking-other', 'trip-1'));
            const form = await mountForm();
            form.tripId.value = 'trip-1';
            await flushPromises();
            return () => form.onSaveSubmit();
        }

        async function restore() {
            table('bookings').update('booking-1', (draft) => {
                draft.deleted_at = '2026-06-15T12:00:00Z';
            });
            table('booking_tickets').insert(ticket('ticket-other', 'booking-other'));
            table('bookings').insert(booking('booking-other', 'trip-1'));
            const form = await mountForm();
            form.confirmRestoreBooking();
            return () => mocks.confirm.mock.lastCall?.[0].onOk() as Promise<void>;
        }

        async function confirmLate() {
            table('bookings').update('booking-1', (draft) => {
                draft.confirmation_expires_at = '2026-06-15T12:00:00Z';
            });
            table('booking_tickets').insert(ticket('ticket-other', 'booking-other'));
            table('bookings').insert(booking('booking-other', 'trip-1'));
            const form = await mountForm();
            return () => form.onConfirmBooking();
        }

        it.each([
            { what: 'moved to the trip', prepare: moveToTrip1, saved: 'programsControlAdmin.bookingSaved' },
            { what: 'restored', prepare: restore, saved: 'programsControlAdmin.bookingRestored' },
            { what: 'confirmed too late', prepare: confirmLate, saved: 'programsControlAdmin.bookingConfirmed' },
        ])('gives the last seat to the booking $what or to the guest who boards, whoever is first', async ({ prepare, saved }) => {
            const take = await prepare();
            const before = { ...table('bookings').get('booking-1') };

            await together(boardKim, take);

            expect(boarded()).toEqual(['ticket-kim']);
            expect(notices()).toEqual([BOARDED, FULL]);
            expect(table('bookings').get('booking-1')).toMatchObject(before);

            await useManifest().remove({ bookingId: 'booking-kim' });
            mocks.notify.mockClear();
            await boardDuringWrite(take, boardKim);

            expect(boarded()).toEqual([]);
            expect(notices()).toEqual([saved, FULL]);
        });

        it('does not add a ticket to a booking whose guest boards just before', async () => {
            const form = await mountForm();

            await together(() => board('ticket-1', 'booking-1'), () => submitTicket(form, newTicket));

            expect(notices()).toEqual([BOARDED, 'programsControlAdmin.ticketsLockedByCheckIn']);
            expect(table('booking_tickets').toArray.map(({ name }) => name)).not.toContain('Lou');
        });

        it('boards nobody of a booking that moves just before', async () => {
            table('bookings').delete('booking-2');
            const form = await mountForm();
            form.tripId.value = 'trip-2';
            await flushPromises();

            await boardDuringWrite(form.onSaveSubmit, () => board('ticket-1', 'booking-1'));

            expect(boarded()).toEqual([]);
            expect(notices()).toEqual(['programsControlAdmin.bookingSaved', 'programsControl.checkInNoLongerListed']);
        });

        describe('that the device has not saved yet', () => {
            /** Boards the guest of the booking, until the device answers. */
            function boardSlowly() {
                let answer!: (error?: Error) => void;
                saveAction.mockReturnValueOnce(
                    new Promise((resolve, reject) => (answer = (error) => (error ? reject(error) : resolve()))),
                );
                const boarding = board('ticket-1', 'booking-1');

                return async (error?: Error) => {
                    answer(error);
                    await boarding;
                    await flushPromises();
                };
            }
            async function openWithChosenTrip() {
                table('bookings').delete('booking-2');
                const form = await mountForm();
                form.tripId.value = 'trip-2';
                form.contactName.value = 'Alicia';
                await flushPromises();

                return form;
            }

            it.each([
                { answer: 'refuses it', error: new Error('disk full'), tripId: 'trip-2', lock: '' },
                { answer: 'saves it', error: undefined, tripId: 'trip-1', lock: 'programsControlAdmin.tripLockedByCheckIn' },
            ])('holds the chosen trip until the device $answer', async ({ error, tripId, lock }) => {
                const form = await openWithChosenTrip();
                const answer = boardSlowly();
                await flushPromises();
                // The guest shows on board at once.
                expect(boarded()).toEqual(['ticket-1']);
                expect(form.checkIn.canUndoCheckIn.value).toBe(true);
                expect([form.tripId.value, form.settledLocks.value.tripReason]).toEqual(['trip-2', '']);

                await answer(error);
                expect([form.tripId.value, form.settledLocks.value.tripReason]).toEqual([tripId, lock]);
                expect(form.contactName.value).toBe('Alicia');
            });

            it('does not move the booking when staff save it meanwhile', async () => {
                const form = await openWithChosenTrip();
                const answer = boardSlowly();
                await flushPromises();
                const saving = form.onSaveSubmit();
                await answer();
                await saving;

                expect(notices()).toEqual([BOARDED, 'programsControlAdmin.tripLockedByCheckIn']);
                expect(table('bookings').get('booking-1')).toMatchObject({ trip_id: 'trip-1', contact_name: 'Alice' });
            });

            it('says why it saves nothing on a booking that is being cancelled', async () => {
                const form = await mountForm();
                form.contactName.value = 'Alicia';
                await flushPromises();
                let finish!: () => void;
                saveAction.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
                const cancellation = writeLocally('bookings', (bookings) =>
                    bookings.update('booking-1', (draft) => {
                        draft.deleted_at = '2026-06-15T12:00:00Z';
                    }),
                );
                await flushPromises();
                expect([form.settledLocks.value.saveReason, form.settledLocks.value.areTicketsReadOnly]).toEqual(['', false]);
                await form.onSaveSubmit();

                expect(notices()).toEqual(['programsControlAdmin.saveLockedByCancellation']);
                expect(mocks.updateBooking).not.toHaveBeenCalled();
                finish();
                await cancellation;
                await flushPromises();
                expect(form.settledLocks.value.saveReason).toBe('programsControlAdmin.saveLockedByCancellation');
            });
        });

        it('puts back the saved trip when another device boards the guest', async () => {
            table('bookings').delete('booking-2');
            const form = await mountForm();
            form.tripId.value = 'trip-2';
            form.contactName.value = 'Alicia';
            await flushPromises();
            table('passengers').insert({
                id: 'passenger-1', voyage_id: 'trip-1', booking_id: 'booking-1', booking_ticket_id: 'ticket-1', name: 'Alice',
            });
            await flushPromises();

            expect([form.tripId.value, form.contactName.value]).toEqual(['trip-1', 'Alicia']);
        });

        describe('while the form is validated', () => {
            beforeEach(() => {
                table('bookings').delete('booking-2');
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
            });
            afterEach(() => vi.useRealTimers());

            /** The validation starts a few milliseconds after the click: `act` is over by then. */
            async function saveDuring(form: Awaited<ReturnType<typeof mountForm>>, act: () => unknown) {
                const saving = form.onSaveSubmit();
                await act();
                await flushPromises();
                expect(notices()).not.toContain('programsControlAdmin.bookingSaved');
                await vi.advanceTimersByTimeAsync(1_000);
                await saving;
            }

            it('says why the booking did not move, and keeps the other changes to save', async () => {
                const form = await mountForm();
                form.tripId.value = 'trip-2';
                form.contactName.value = 'Alicia';
                await flushPromises();

                await saveDuring(form, () => board('ticket-1', 'booking-1'));

                expect(notices()).toEqual([BOARDED, 'programsControlAdmin.tripLockedByCheckIn']);
                expect(table('bookings').get('booking-1')).toMatchObject({ trip_id: 'trip-1', contact_name: 'Alice' });
                expect(form.tripId.value).toBe('trip-1');
                expect(form.contactName.value).toBe('Alicia');
                expect(form.hasUnsavedChanges.value).toBe(true);
            });

            it('saves the other changes when staff did not choose another trip', async () => {
                const form = await mountForm();
                form.contactName.value = 'Alicia';
                await flushPromises();

                await saveDuring(form, () => board('ticket-1', 'booking-1'));

                expect(notices()).toEqual([BOARDED, 'programsControlAdmin.bookingSaved']);
                expect(table('bookings').get('booking-1')).toMatchObject({ trip_id: 'trip-1', contact_name: 'Alicia' });
            });

            it('leaves the booking on the trip where another device just moved it', async () => {
                const form = await mountForm();
                form.contactName.value = 'Alicia';
                await flushPromises();

                await saveDuring(form, () =>
                    table('bookings').update('booking-1', (draft) => {
                        draft.trip_id = 'trip-2';
                    }),
                );

                expect(notices()).toEqual(['programsControlAdmin.bookingSaved']);
                expect(table('bookings').get('booking-1')).toMatchObject({ trip_id: 'trip-2', contact_name: 'Alicia' });
            });
        });

        describe('that lasts', () => {
            afterEach(() => vi.useRealTimers());

            /** It stops before the guest is on the manifest, until `finish()`. */
            function startBoarding(ticketId: string, bookingId: string) {
                let finish!: () => void;
                const promise = new Promise<void>((resolve) => {
                    finish = resolve;
                });
                const boarding = board(ticketId, bookingId, promise);

                return { finish, boarding };
            }

            it('does not move a booking whose guest is boarding', async () => {
                table('bookings').delete('booking-2');
                const form = await mountForm();
                form.tripId.value = 'trip-2';
                await flushPromises();
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
                const { finish, boarding } = startBoarding('ticket-1', 'booking-1');

                const saving = form.onSaveSubmit();
                await vi.advanceTimersByTimeAsync(1_000);
                expect(form.isSubmitting.value).toBe(true);
                finish();
                await Promise.all([boarding, saving]);

                expect(notices()).toEqual([BOARDED, 'programsControlAdmin.tripLockedByCheckIn']);
                expect(table('bookings').get('booking-1')?.trip_id).toBe('trip-1');
            });

            it('adds the ticket after 10 seconds, once, and shows until then that it is saving', async () => {
                const form = await mountForm();
                vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
                void startBoarding('ticket-kim', 'booking-kim');

                const presses = [submitTicket(form, newTicket), submitTicket(form, newTicket)];
                await vi.advanceTimersByTimeAsync(9_000);
                expect(form.isSavingTicket.value).toBe(true);
                expect(notices()).toEqual([]);
                await vi.advanceTimersByTimeAsync(1_000);
                await Promise.all(presses);

                expect(form.isSavingTicket.value).toBe(false);
                expect(notices()).toEqual(['programsControlAdmin.ticketAdded']);
                expect(table('booking_tickets').toArray.filter(({ name }) => name === 'Lou')).toHaveLength(1);
            });

            it('saves at once a change that takes no seat', async () => {
                const form = await mountForm();
                void startBoarding('ticket-kim', 'booking-kim');
                form.contactName.value = 'Alicia';

                await form.onSaveSubmit();
                form.openEditTicket(table('booking_tickets').get('ticket-1') as never);
                await submitTicket(form, newTicket);

                expect(notices()).toEqual(['programsControlAdmin.bookingSaved', 'programsControlAdmin.ticketSaved']);
            });
        });
    });

    describe('removing a ticket', () => {
        const table = (name: string) =>
            (mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>)[name].value;
        const lastQuestion = () => mocks.confirm.mock.lastCall?.[0];
        const ticketIds = () => table('booking_tickets').toArray.map(({ id }) => id);

        /** What the write tells the server besides the row, once per write to the booking. */
        function spyOnAnnouncements() {
            const update = vi.spyOn(table('bookings'), 'update');
            return () => update.mock.calls.map(([, config]) => (config as { metadata?: unknown }).metadata);
        }

        async function ask() {
            const form = await mountForm();
            const line = form.ticketLines.value.find(({ ticket: { id } }) => id === 'ticket-1')!;
            form.confirmDeleteTicket(line);
            await flushPromises();
        }

        async function answer() {
            await lastQuestion().onOk();
            await flushPromises();
        }

        beforeEach(() => {
            table('trips').update('trip-1', (draft) => {
                draft.scheduled_departure_at = new Date(Date.now() + 3_600_000).toISOString();
            });
        });

        it('cancels the whole booking with its last ticket, and says so', async () => {
            table('booking_tickets').delete('ticket-2');
            await ask();

            expect(lastQuestion().okLabel).toBe('programsControlAdmin.cancelBooking');
            expect(lastQuestion().message).toContain('programsControl.cancelsWholeBooking');
            await answer();

            expect(table('bookings').get('booking-1')).toMatchObject({
                deleted_at: expect.any(String),
                cancelled_by: 'staff',
            });
            expect(ticketIds()).toContain('ticket-1');
        });

        it.each([
            { contact_email: 'alice@example.com', said: 'programsControl.emailsToSend', sent: { is_email_announced: true } },
            { contact_email: null, said: 'programsControl.noEmailToGuest', sent: undefined },
        ])('tells the server what the question on the last ticket said: $said', async ({ contact_email, said, sent }) => {
            table('booking_tickets').delete('ticket-2');
            table('bookings').update('booking-1', (draft) => void Object.assign(draft, { contact_email }));
            const announcements = spyOnAnnouncements();
            await ask();

            expect(lastQuestion().message).toContain(said);
            await answer();

            expect(announcements()).toEqual([sent]);
        });

        it('keeps the booking when other tickets stay', async () => {
            const announcements = spyOnAnnouncements();
            await ask();

            expect(lastQuestion().okLabel).toBe('programsControlAdmin.removeTicket');
            await answer();

            expect(ticketIds()).not.toContain('ticket-1');
            expect(announcements()).toEqual([]);
        });

        it('asks again, and follows the last question, when the ticket became the last one meanwhile', async () => {
            const announcements = spyOnAnnouncements();
            await ask();
            table('booking_tickets').delete('ticket-2');
            await answer();

            expect(announcements()).toEqual([]);
            expect(lastQuestion().okLabel).toBe('programsControlAdmin.cancelBooking');
            await answer();

            expect(announcements()).toEqual([{ is_email_announced: true }]);
        });

        it('asks again, and follows the last question, when the ticket is no longer the last one', async () => {
            table('booking_tickets').delete('ticket-2');
            const announcements = spyOnAnnouncements();
            await ask();
            table('booking_tickets').insert(ticket('ticket-late', 'booking-1'));
            await answer();

            expect(ticketIds()).toContain('ticket-1');
            expect(lastQuestion().okLabel).toBe('programsControlAdmin.removeTicket');
            await answer();

            expect(ticketIds()).not.toContain('ticket-1');
            expect(announcements()).toEqual([]);
        });
    });

    it('keeps each answer with its question when the questions of the program change', async () => {
        const { programs, booking_tickets: tickets } = mocks.context.collections as Record<
            string,
            ReturnType<typeof collectionOf>
        >;
        const setQuestions = async (questions: string[]) => {
            programs.value.update('program-1', (draft) => {
                draft.booking_questions = JSON.stringify(questions);
            });
            await flushPromises();
        };
        tickets.value.update('ticket-1', (draft) => {
            draft.custom_fields = JSON.stringify({ 'Swim?': 'Yes', 'Allergies?': 'Nuts' });
        });
        await setQuestions(['Swim?', 'Allergies?']);
        const form = await mountForm();
        form.customAnswers.value = ['No', 'Nuts'];

        await setQuestions(['Age?', 'Allergies?', 'Swim?']);

        expect(form.customAnswers.value).toEqual(['', 'Nuts', 'No']);
    });

    it('saves the booking and the answers of its tickets as one action, or nothing', async () => {
        const { updateBooking, updateTicketAnswers } = mocks.actualCrud();
        mocks.updateBooking.mockImplementationOnce(updateBooking).mockImplementationOnce(updateBooking);
        mocks.updateTicketAnswers.mockImplementation(updateTicketAnswers);
        const { programs, bookings, booking_tickets: tickets } = mocks.context.collections as Record<
            string,
            ReturnType<typeof collectionOf>
        >;
        programs.value.update('program-1', (draft) => {
            draft.booking_questions = '["Swim?"]';
        });
        const form = await mountForm();
        const save = () => {
            form.contactName.value = 'Alicia';
            form.customAnswers.value = ['Yes'];
            return form.onSaveSubmit();
        };
        saveAction.mockClear().mockRejectedValueOnce(new Error('Disk full'));

        await save();
        expect(bookings.value.get('booking-1')).toMatchObject({ contact_name: 'Alice' });
        expect(tickets.value.get('ticket-1')).toMatchObject({ custom_fields: null });

        await save();
        expect(saveAction).toHaveBeenCalledTimes(2);
        expect(saveAction.mock.lastCall![0].map(({ key }) => key)).toEqual(['booking-1', 'ticket-1', 'ticket-2']);
        expect(bookings.value.get('booking-1')).toMatchObject({ contact_name: 'Alicia' });
    });

    describe('the answers and the other fields follow the booking alike', () => {
        const table = (name: string) =>
            (mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>)[name].value;
        const change = async (name: string, id: string, values: Record<string, unknown>) => {
            table(name).update(id, (draft) => void Object.assign(draft, values));
            await flushPromises();
        };
        const setQuestions = (questions: string[]) =>
            change('programs', 'program-1', { booking_questions: JSON.stringify(questions) });
        const setAnswers = (ticketId: string, answers: Record<string, string>) =>
            change('booking_tickets', ticketId, { custom_fields: JSON.stringify(answers) });
        /** The device refuses the next action, once `act` is over. */
        const refuseNextAction = (act: () => unknown = () => undefined) =>
            saveAction.mockImplementationOnce(async () => {
                await act();
                throw new Error('Disk full');
            });
        const shown = (form: Awaited<ReturnType<typeof mountForm>>) => [
            form.contactName.value,
            form.contactEmail.value,
            form.contactPhone.value,
            ...form.customAnswers.value,
        ];
        const SAVED = ['Alice', 'alice@example.com', '+15145550100', 'Yes', 'Nuts'];
        const TYPED = ['Alicia', 'alicia@example.com', '514 555-1234', 'No', 'Milk'];

        async function typeInForm() {
            const form = await mountForm();
            expect(shown(form)).toEqual(SAVED);
            [form.contactName.value, form.contactEmail.value, form.contactPhone.value] = TYPED;
            form.customAnswers.value = TYPED.slice(3);
            await flushPromises();

            return form;
        }

        beforeEach(async () => {
            const { updateBooking, updateTicketAnswers } = mocks.actualCrud();
            mocks.updateBooking.mockImplementation(updateBooking);
            mocks.updateTicketAnswers.mockImplementation(updateTicketAnswers);
            await setQuestions(['Swim?', 'Allergies?']);
            await setAnswers('ticket-1', { 'Swim?': 'Yes', 'Allergies?': 'Nuts' });
            await setAnswers('ticket-2', { 'Swim?': 'Yes', 'Allergies?': 'Nuts' });
        });
        afterEach(() => {
            mocks.updateBooking.mockReset();
            mocks.updateTicketAnswers.mockReset();
        });

        it('stay as they were typed when the device refuses them, and the next try saves them', async () => {
            const form = await typeInForm();
            refuseNextAction();
            await form.onSaveSubmit();
            await flushPromises();

            expect(mocks.notify.mock.lastCall?.[0].type).toBe('negative');
            expect(table('bookings').get('booking-1')).toMatchObject({ contact_name: 'Alice' });
            expect(shown(form)).toEqual(TYPED);
            expect(form.hasUnsavedChanges.value).toBe(true);
            expect(form.customAnswerErrors.value).toEqual({});

            await form.onSaveSubmit();
            await flushPromises();
            expect(table('bookings').get('booking-1')).toMatchObject({ contact_name: 'Alicia' });
            expect(table('booking_tickets').get('ticket-2')).toMatchObject({
                custom_fields: JSON.stringify({ 'Swim?': 'No', 'Allergies?': 'Milk' }),
            });
            expect(shown(form)).toEqual(TYPED);
            expect(form.hasUnsavedChanges.value).toBe(false);
        });

        it('go back to what is saved when the server refuses them later, without an error', async () => {
            await setAnswers('ticket-1', {});
            const form = await mountForm();
            form.contactName.value = 'Alicia';
            form.customAnswers.value = ['No', ''];
            await form.onSaveSubmit();
            expect(form.customAnswerErrors.value).toHaveProperty('1');
            form.customAnswers.value = ['No', 'Milk'];
            await form.onSaveSubmit();
            await flushPromises();
            expect(form.hasUnsavedChanges.value).toBe(false);

            await change('bookings', 'booking-1', { contact_name: 'Alice' });
            await setAnswers('ticket-1', {});

            expect(form.contactName.value).toBe('Alice');
            expect(form.customAnswers.value).toEqual(['', '']);
            expect(form.customAnswerErrors.value).toEqual({});
            expect(form.hasUnsavedChanges.value).toBe(false);
        });

        it('take what another device changes, except what is typed here', async () => {
            const form = await mountForm();
            form.contactName.value = 'Alicia';
            form.customAnswers.value = ['No', 'Nuts'];
            const changeElsewhere = async () => {
                await change('bookings', 'booking-1', { contact_name: 'Bob', contact_email: 'bob@example.com' });
                await setAnswers('ticket-1', { 'Swim?': 'A little', 'Allergies?': 'Milk' });
            };
            await changeElsewhere();

            expect(shown(form)).toEqual(['Alicia', 'bob@example.com', '+15145550100', 'No', 'Milk']);
            expect(form.hasUnsavedChanges.value).toBe(true);
        });

        it('leave what another device changes while this one saves something else', async () => {
            table('bookings').delete('booking-2');
            const form = await mountForm();
            let finish!: () => void;
            saveAction.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
            const other = writeLocally('booking_tickets', (tickets) =>
                tickets.update('ticket-3', (draft) => void Object.assign(draft, { name: 'Lou' })),
            );
            await change('bookings', 'booking-1', { trip_id: 'trip-2', contact_email: 'bob@example.com' });
            await setAnswers('ticket-1', { 'Swim?': 'Yes', 'Allergies?': 'Milk' });
            // The form still holds the trip, the address and the answer of before.
            expect([form.tripId.value, ...shown(form)]).toEqual(['trip-1', ...SAVED]);

            form.contactName.value = 'Alicia';
            form.customAnswers.value = ['No', 'Nuts'];
            await form.onSaveSubmit();
            finish();
            await other;
            await flushPromises();

            expect(table('bookings').get('booking-1')).toMatchObject({
                trip_id: 'trip-2',
                contact_name: 'Alicia',
                contact_email: 'bob@example.com',
            });
            expect(table('booking_tickets').get('ticket-1')).toMatchObject({
                custom_fields: JSON.stringify({ 'Swim?': 'No', 'Allergies?': 'Milk' }),
            });
            expect([form.tripId.value, ...shown(form)]).toEqual([
                'trip-2', 'Alicia', 'bob@example.com', '+15145550100', 'No', 'Milk',
            ]);
        });

        it('keep what is typed when the questions change during a save that the device refuses', async () => {
            const form = await typeInForm();
            refuseNextAction(() => setQuestions(['Age?', 'Allergies?', 'Swim?']));
            await form.onSaveSubmit();
            await flushPromises();

            expect(shown(form)).toEqual([...TYPED.slice(0, 3), '', 'Milk', 'No']);
            expect(form.hasUnsavedChanges.value).toBe(true);
        });

        it('show what is saved when a question comes back with another answer', async () => {
            const form = await mountForm();
            await setQuestions(['Allergies?']);
            await setAnswers('ticket-1', { 'Swim?': 'A little', 'Allergies?': 'Nuts' });
            await setQuestions(['Swim?', 'Allergies?']);

            expect(form.customAnswers.value).toEqual(['A little', 'Nuts']);
            expect(form.hasUnsavedChanges.value).toBe(false);
        });

        it('keep what is typed while the program is missing for a moment', async () => {
            const form = await typeInForm();
            const program = { ...table('programs').get('program-1')! };
            table('programs').delete('program-1');
            await flushPromises();
            table('programs').insert(program);
            await flushPromises();

            expect(shown(form)).toEqual(TYPED);
        });

        const NOT_READY = new LocalDataNotReadyError().message;
        const answersOf = (ticketId: string) => JSON.parse(String(table('booking_tickets').get(ticketId)?.custom_fields));
        async function withoutProgram<T>(act: () => Promise<T>): Promise<void> {
            const program = { ...table('programs').get('program-1')! };
            table('programs').delete('program-1');
            await flushPromises();
            await act();
            table('programs').insert(program);
            await flushPromises();
        }

        it('save nothing while the program is missing if an answer is typed, and say so', async () => {
            const form = await typeInForm();
            await withoutProgram(() => form.onSaveSubmit());

            expect(mocks.notify.mock.lastCall?.[0]).toMatchObject({ type: 'negative', message: NOT_READY });
            expect(answersOf('ticket-1')).toEqual({ 'Swim?': 'Yes', 'Allergies?': 'Nuts' });
            expect(table('bookings').get('booking-1')).toMatchObject({ contact_name: 'Alice' });
            expect(shown(form)).toEqual(TYPED);
            expect(form.hasUnsavedChanges.value).toBe(true);

            await form.onSaveSubmit();
            expect(answersOf('ticket-2')).toEqual({ 'Swim?': 'No', 'Allergies?': 'Milk' });
        });

        it('save the other fields while the program is missing if no answer is typed', async () => {
            const form = await mountForm();
            form.contactName.value = 'Alicia';
            await withoutProgram(() => form.onSaveSubmit());

            expect(table('bookings').get('booking-1')).toMatchObject({ contact_name: 'Alicia' });
            expect(answersOf('ticket-1')).toEqual({ 'Swim?': 'Yes', 'Allergies?': 'Nuts' });
            expect(form.hasUnsavedChanges.value).toBe(false);
        });

        it('save nothing when the program goes while the save waits for its turn', async () => {
            table('bookings').delete('booking-2');
            const form = await typeInForm();
            form.tripId.value = 'trip-2';
            await flushPromises();
            let finishBoarding!: () => void;
            const boarding = inSeatTurn(() => new Promise<void>((resolve) => (finishBoarding = resolve)));
            const saving = form.onSaveSubmit();
            await vi.waitFor(() => expect(form.isSubmitting.value).toBe(true));
            await flushPromises();
            await withoutProgram(async () => {
                finishBoarding();
                await Promise.all([boarding, saving]);
            });

            expect(mocks.notify.mock.lastCall?.[0]).toMatchObject({ type: 'negative', message: NOT_READY });
            expect(table('bookings').get('booking-1')).toMatchObject({ trip_id: 'trip-1', contact_name: 'Alice' });
            expect(answersOf('ticket-1')).toEqual({ 'Swim?': 'Yes', 'Allergies?': 'Nuts' });
            expect(form.hasUnsavedChanges.value).toBe(true);
        });

        it('add no ticket while the program is missing: its answers would be empty', async () => {
            table('booking_tickets').delete('ticket-2');
            const form = await mountForm();
            await withoutProgram(() =>
                submitTicket(form, { ticketTypeId: 'type-1', name: 'Lou', email: '', country: 'CA' }),
            );

            expect(mocks.notify.mock.lastCall?.[0]).toMatchObject({ type: 'negative', message: NOT_READY });
            expect(form.ticketLines.value).toHaveLength(1);
        });

        it('start empty for a question named like a property of every object', async () => {
            await setQuestions(['constructor']);
            const form = await mountForm();
            expect(form.customAnswers.value).toEqual(['']);
            expect(form.hasUnsavedChanges.value).toBe(false);

            form.customAnswers.value = ['Yes'];
            await setQuestions(['Swim?', 'constructor']);
            expect(form.customAnswers.value).toEqual(['Yes', 'Yes']);
            expect(form.hasUnsavedChanges.value).toBe(true);
        });

        it('follow the next ticket when the first one goes, except what is typed', async () => {
            await setAnswers('ticket-2', { 'Swim?': 'A little', 'Allergies?': 'Milk' });
            const form = await mountForm();
            form.customAnswers.value = ['No', 'Nuts'];
            table('booking_tickets').delete('ticket-1');
            await flushPromises();

            expect(form.customAnswers.value).toEqual(['No', 'Milk']);
            expect(form.hasUnsavedChanges.value).toBe(true);
        });

        it('keep the answers typed for a first ticket that the device refuses', async () => {
            table('booking_tickets').delete(['ticket-1', 'ticket-2']);
            table('bookings').delete('booking-2');
            const form = await mountForm();
            form.customAnswers.value = ['No', 'Milk'];
            const addTicket = () =>
                submitTicket(form, { ticketTypeId: 'type-1', name: 'Lou', email: '', country: 'CA' });
            refuseNextAction();
            await addTicket();
            await flushPromises();

            expect(mocks.notify.mock.lastCall?.[0].type).toBe('negative');
            expect(form.customAnswers.value).toEqual(['No', 'Milk']);

            await addTicket();
            await flushPromises();
            expect(form.ticketLines.value).toHaveLength(1);
            expect(form.hasUnsavedChanges.value).toBe(false);
        });
    });

    it('sends the answers only when they changed', async () => {
        const { programs } = mocks.context.collections as Record<string, ReturnType<typeof collectionOf>>;
        programs.value.update('program-1', (draft) => {
            draft.booking_questions = '["Swim?"]';
        });
        const form = await mountForm();

        // The tickets have no answers: `custom_fields` is null.
        form.contactName.value = 'Alicia';
        await form.onSaveSubmit();
        expect(mocks.updateBooking).toHaveBeenCalledTimes(1);
        expect(mocks.updateTicketAnswers).not.toHaveBeenCalled();

        form.customAnswers.value = ['Yes'];
        await form.onSaveSubmit();
        expect(mocks.updateTicketAnswers.mock.calls).toEqual([
            [expect.any(Function), 'ticket-1', { 'Swim?': 'Yes' }],
            [expect.any(Function), 'ticket-2', { 'Swim?': 'Yes' }],
        ]);
    });
});
