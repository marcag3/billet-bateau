import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import type { PassengerOutput } from '../powersync/passengers.collection';
import {
    ticketBoardingBlock,
    type ControlPanelBookingTicketRow,
} from '../utilities/control-panel-manifest';
import { describeError } from '../utilities/describe-error';
import { hasSeatsForTickets, hasSeatsToBoard } from '../utilities/trip-seats';
import { canDoVoyageAction, findTripVoyage, voyageActionBlock } from '../utilities/trip-voyage';
import { useBookingAdminCrud, type WalkInBookingUpsertInput } from './useBookingAdminCrud';
import type { ControlPanelTripCardModel } from './useControlPanelDayBoard';
import { useControlVoyageAdminOps } from './useControlVoyageAdminOps';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';

type BoardingInput = {
    card: ControlPanelTripCardModel;
    bookingId: string;
    tickets: ControlPanelBookingTicketRow[];
};

/** The card of the trip as it is now, or null when the trip is gone since staff opened the dialog. */
type CurrentCard = { card: ControlPanelTripCardModel | null };

/** Tickets being boarded right now: a second press before they are on the manifest changes nothing. */
const boardingTicketIds = new Set<string>();

/**
 * Everything that puts someone on the manifest of a departure or takes them off, and the seats that this
 * gives away. Each verb reads the rows again before it writes, since another device may have changed them
 * while a dialog was open, and tells staff the result or why nothing changed. None of them throws.
 */
export function useManifest() {
    const powersync = getAppPowerSyncContext();
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();
    const { confirmBooking, createWalkInBooking } = useBookingAdminCrud();
    const { voyageFieldsOf, createVoyage } = useControlVoyageAdminOps();

    function manifestCollections() {
        const { voyages, passengers, check_ins: checkIns, booking_tickets: tickets } = powersync.collections;
        if (!voyages.value || !passengers.value || !checkIns.value || !tickets.value) {
            throw new Error('Collections not ready.');
        }
        return {
            voyages: voyages.value,
            passengers: passengers.value,
            checkIns: checkIns.value,
            tickets: tickets.value,
        };
    }

    /** @param block Of `voyageActionBlock()`. */
    function assertPossible(block: string | null): void {
        if (block !== null) {
            throw new Error(t(block));
        }
    }

    /**
     * The order matters: the departure, the check-in, the passengers, then the confirmation. A try after a
     * failure halfway finds what the first one wrote.
     */
    async function writeBoarding({ card, bookingId, tickets: chosenTickets }: BoardingInput): Promise<void> {
        const collections = manifestCollections();
        const { trip } = card;
        const [voyages, checkIns, passengers] = await Promise.all([
            collections.voyages.toArrayWhenReady(),
            collections.checkIns.toArrayWhenReady(),
            collections.passengers.toArrayWhenReady(),
        ]);

        // The server would accept the guests on a departure that has arrived, for devices that boarded
        // them offline.
        const voyage = findTripVoyage(voyages, String(trip.id));
        assertPossible(voyageActionBlock(voyage, 'board'));
        const voyageFields = voyageFieldsOf(trip);

        // Before the seats are counted: someone on board already has one.
        const onBoardTicketIds = new Set(passengers.map((passenger) => passenger.booking_ticket_id));
        const tickets = chosenTickets.filter((ticket) => !onBoardTicketIds.has(ticket.id));
        if (tickets.length === 0) {
            throw new Error(t('programsControl.checkInAlreadyOnBoard'));
        }

        if (!hasSeatsToBoard(card, tickets)) {
            throw new Error(t('programsControl.capacityFull'));
        }

        const voyageId = voyage?.id ?? (await createVoyage(voyageFields));

        const existingCheckIn = checkIns.find(
            (checkIn) => String(checkIn.booking_id ?? '').trim() === bookingId,
        );
        // One check-in per booking, sharing its id: two offline devices that each board
        // part of the same group then upload the same row instead of rejecting one another.
        const checkInId = existingCheckIn?.id ?? bookingId;
        if (existingCheckIn == null) {
            await collections.checkIns
                .insert({
                    id: checkInId,
                    booking_id: bookingId,
                    voyage_id: voyageId,
                    notes: null,
                })
                .isPersisted.promise;
        }

        for (const ticket of tickets) {
            const name = ticket.name.trim();
            if (name.length === 0) {
                continue;
            }
            await collections.passengers
                .insert({
                    id: ulid(),
                    voyage_id: voyageId,
                    name,
                    booking_id: bookingId,
                    booking_ticket_id: ticket.id,
                    check_in_id: checkInId,
                    notes: null,
                })
                .isPersisted.promise;
        }

        // Whoever boards is confirmed. Sent last: the server then sees the check-in and does not
        // email a confirmation to someone on the boat.
        if (tickets.some((ticket) => ticket.awaiting_confirmation)) {
            await confirmBooking(bookingId);
        }

        void powersync.refreshOutboxSnapshot();
    }

    /**
     * Takes them off the manifest, then their check-ins that nobody is left on: a check-in alone makes its
     * booking count as boarded.
     */
    async function writeRemoval(leaving: PassengerOutput[]): Promise<void> {
        const { passengers, checkIns } = manifestCollections();
        const savedCheckIns = await checkIns.toArrayWhenReady();

        for (const { id } of leaving) {
            await passengers.delete(id).isPersisted.promise;
        }

        // Read after the deletions: another device may have boarded the rest of the group meanwhile.
        const staying = await passengers.toArrayWhenReady();
        const isOn = (checkIn: (typeof savedCheckIns)[number]) => (passenger: PassengerOutput) =>
            passenger.check_in_id === checkIn.id ||
            (checkIn.booking_id !== null && passenger.booking_id === checkIn.booking_id);

        for (const checkIn of savedCheckIns) {
            if (leaving.some(isOn(checkIn)) && !staying.some(isOn(checkIn))) {
                await checkIns.delete(checkIn.id).isPersisted.promise;
            }
        }

        void powersync.refreshOutboxSnapshot();
    }

    /**
     * Boards the given tickets of one booking, except those that another device boarded meanwhile, and
     * confirms the booking. The rest of it stays pending (absent after departure).
     */
    async function board(input: Omit<BoardingInput, 'card'> & CurrentCard): Promise<void> {
        const { card } = input;
        const bookingId = input.bookingId.trim();
        const chosen = input.tickets.filter(
            (ticket) => String(ticket.booking_id).trim() === bookingId && !boardingTicketIds.has(ticket.id),
        );

        if (bookingId.length === 0 || chosen.length === 0) {
            return;
        }

        chosen.forEach((ticket) => boardingTicketIds.add(ticket.id));
        await runWithNotify(
            async () => {
                const tickets = chosen.filter((ticket) => ticketBoardingBlock(ticket.id, card) !== 'unlisted');
                if (card === null || (tickets.length === 0 && canDoVoyageAction(card.voyage, 'board'))) {
                    throw new Error(t('programsControl.checkInNoLongerListed'));
                }
                await writeBoarding({ card, bookingId, tickets });
            },
            {
                successMessage: t('programsControl.checkInSuccess'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        ).finally(() => chosen.forEach((ticket) => boardingTicketIds.delete(ticket.id)));
    }

    /**
     * Takes off one person, with or without a booking, or everyone who boarded with a booking. On the water,
     * a guest with a booking then counts as absent.
     */
    async function remove(who: { passengerId: string } | { bookingId: string }): Promise<void> {
        await runWithNotify(
            async () => {
                const collections = manifestCollections();
                const [passengers, voyages] = await Promise.all([
                    collections.passengers.toArrayWhenReady(),
                    collections.voyages.toArrayWhenReady(),
                ]);

                const leaving = passengers.filter((passenger) =>
                    'passengerId' in who ? passenger.id === who.passengerId : passenger.booking_id === who.bookingId,
                );
                if (leaving.length === 0) {
                    throw new Error(
                        t(
                            'passengerId' in who
                                ? 'programsControl.passengerAlreadyRemoved'
                                : 'programsControl.checkInAlreadyUndone',
                        ),
                    );
                }

                for (const passenger of leaving) {
                    const voyage = voyages.find((row) => row.id === passenger.voyage_id) ?? null;
                    assertPossible(
                        'passengerId' in who
                            ? voyageActionBlock(voyage, 'removePassenger', passenger)
                            : voyageActionBlock(voyage, 'undoCheckIn'),
                    );
                }

                await writeRemoval(leaving);

                return leaving.some((passenger) => passenger.booking_id !== null);
            },
            {
                successMessage: (hadBooking) =>
                    t(hadBooking ? 'programsControl.checkInUndone' : 'programsControl.passengerRemoved'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    /**
     * Gives away the seats of guests who are not here, except those who boarded, cancelled or changed trip
     * meanwhile. Boarding one of them later readmits them.
     */
    async function releaseSeats({ card, ticketIds }: CurrentCard & { ticketIds: string[] }): Promise<void> {
        if (ticketIds.length === 0) {
            return;
        }

        await runWithNotify(
            async () => {
                const { tickets, voyages } = manifestCollections();
                if (card !== null) {
                    const voyage = findTripVoyage(await voyages.toArrayWhenReady(), String(card.trip.id));
                    const moment = { trip: card.trip, nowMs: Date.now() };
                    assertPossible(voyageActionBlock(voyage, 'releaseSeats', moment));
                }

                const expectedIds = (card?.pendingTickets ?? [])
                    .map(({ id }) => id)
                    .filter((id) => ticketIds.includes(id));
                if (expectedIds.length === 0) {
                    throw new Error(t('programsControl.releaseSeatsNobodyLeft'));
                }

                const releasedAt = new Date().toISOString();
                await tickets.update(expectedIds, (drafts) => {
                    for (const draft of drafts) {
                        draft.released_at = releasedAt;
                    }
                }).isPersisted.promise;

                void powersync.refreshOutboxSnapshot();

                return expectedIds.length;
            },
            {
                successMessage: (count) => t('programsControl.seatsReleased', { count }),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    /** Sells seats to a guest without a booking, who boards at once if `boards`. One notice for both. */
    async function sellWalkIn({
        card,
        boards,
        ...sale
    }: Omit<WalkInBookingUpsertInput, 'tripId'> & CurrentCard & { boards: boolean }): Promise<void> {
        await runWithNotify(
            async () => {
                if (card === null) {
                    throw new Error(t('programsControl.walkInTripGone'));
                }
                const tripId = String(card.trip.id);
                const voyages = await manifestCollections().voyages.toArrayWhenReady();
                assertPossible(voyageActionBlock(findTripVoyage(voyages, tripId), 'addBooking'));
                const soldCount = Object.values(sale.ticketQuantities).reduce((sum, quantity) => sum + quantity, 0);
                if (!hasSeatsForTickets(card.seats, soldCount)) {
                    throw new Error(t('programsControl.capacityFull'));
                }

                const { bookingId, ticketIds } = await createWalkInBooking({ ...sale, tripId });
                if (!boards) {
                    return;
                }
                const tickets = ticketIds.map((id) => ({
                    id,
                    name: sale.contactName,
                    booking_id: bookingId,
                    ticket_type_id: null,
                }));
                try {
                    await writeBoarding({ card, bookingId, tickets });
                } catch (error: unknown) {
                    // Staff who read only the reason would sell a second time.
                    const reason = describeError(error, t('programsControl.errorGeneric'));
                    throw new Error(t('programsControl.walkInNotCheckedIn', { reason }), { cause: error });
                }
            },
            {
                successMessage: t(boards ? 'programsControl.walkInCheckedIn' : 'programsControl.walkInAdded'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return { board, remove, releaseSeats, sellWalkIn };
}
