import { useI18n } from 'vue-i18n';
import { ulid } from 'ulid';
import { readyCollection, writeLocally } from '../powersync/local-writes';
import {
    ticketBoardingBlock,
    type ControlPanelBookingTicketRow,
} from '../utilities/control-panel-manifest';
import { isSamePerson, type Boarding } from '../utilities/boarded-people';
import { describeError } from '../utilities/describe-error';
import { hasSeatsForTickets, hasSeatsToBoard } from '../utilities/trip-seats';
import { canDoVoyageAction, findTripVoyage, voyageActionBlock } from '../utilities/trip-voyage';
import { inSeatTurn } from '../utilities/turn-queue';
import { UserFacingError } from '../utilities/user-facing-error';
import { useBookingAdminCrud, type WalkInBookingUpsertInput } from './useBookingAdminCrud';
import type { ControlPanelTripCardModel } from './useControlPanelDayBoard';
import { useControlVoyageAdminOps } from './useControlVoyageAdminOps';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';

type BoardingInput = {
    card: ControlPanelTripCardModel;
    bookingId: string;
    tickets: ControlPanelBookingTicketRow[];
};

type CurrentCard = {
    /** Reads the card of the trip as it is now: null when the trip is gone since staff opened the dialog. */
    currentCard: () => Promise<ControlPanelTripCardModel | null>;
};

/** Tickets being boarded right now: a second press before they are on the manifest changes nothing. */
const boardingTicketIds = new Set<string>();

/**
 * Everything that puts someone on the manifest of a departure or takes them off, and the seats that this
 * gives away. Each verb reads the rows again before it writes, since another device or the verb before may have
 * changed them, and tells staff the result or why nothing changed. None of them throws.
 */
export function useManifest() {
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();
    const { confirmBooking, createWalkInBooking } = useBookingAdminCrud();
    const { voyageFieldsOf, createVoyage } = useControlVoyageAdminOps();

    const notifyInTurn: typeof runWithNotify = (work, notices) => inSeatTurn(() => runWithNotify(work, notices));

    /** @param block Of `voyageActionBlock()`. */
    function assertPossible(block: string | null): void {
        if (block !== null) {
            throw new UserFacingError(t(block));
        }
    }

    /**
     * The order matters: the departure, the passengers, then the confirmation. A try after a failure halfway
     * finds what the first one wrote.
     */
    async function writeBoarding({ card, bookingId, tickets: chosenTickets }: BoardingInput): Promise<void> {
        const { trip } = card;
        const [voyages, passengers] = await Promise.all([
            readyCollection('voyages').toArrayWhenReady(),
            readyCollection('passengers').toArrayWhenReady(),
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
            throw new UserFacingError(t('programsControl.checkInAlreadyOnBoard'));
        }

        if (!hasSeatsToBoard(card, tickets)) {
            const isPartFitting = tickets.some((ticket) => hasSeatsToBoard(card, [ticket]));
            throw new UserFacingError(t(isPartFitting ? 'programsControl.notEnoughSeats' : 'programsControl.capacityFull'));
        }

        const voyageId = voyage?.id ?? (await createVoyage(voyageFields));

        for (const ticket of tickets) {
            const name = ticket.name.trim();
            if (name.length === 0) {
                continue;
            }
            await writeLocally('passengers', (collection) =>
                collection.insert({
                    id: ulid(),
                    voyage_id: voyageId,
                    name,
                    booking_id: bookingId,
                    booking_ticket_id: ticket.id,
                    notes: null,
                }),
            );
        }

        // Whoever boards is confirmed. Sent last: the server then sees them on board and does
        // not email them a confirmation.
        if (tickets.some((ticket) => ticket.awaiting_confirmation)) {
            await confirmBooking(bookingId);
        }
    }

    /**
     * Boards the given tickets of one booking, except those that another device boarded meanwhile, and
     * confirms the booking. The rest of it stays pending (absent after departure).
     */
    async function board(input: Omit<BoardingInput, 'card'> & CurrentCard): Promise<void> {
        const bookingId = input.bookingId.trim();
        const chosen = input.tickets.filter(
            (ticket) => String(ticket.booking_id).trim() === bookingId && !boardingTicketIds.has(ticket.id),
        );

        if (bookingId.length === 0 || chosen.length === 0) {
            return;
        }

        chosen.forEach((ticket) => boardingTicketIds.add(ticket.id));
        await notifyInTurn(
            async () => {
                const card = await input.currentCard();
                const tickets = chosen.filter((ticket) => ticketBoardingBlock(ticket.id, card) !== 'unlisted');
                if (card === null || (tickets.length === 0 && canDoVoyageAction(card.voyage, 'board'))) {
                    throw new UserFacingError(t('programsControl.checkInNoLongerListed'));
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
     * a guest with a booking then counts as absent. A guest whom several devices boarded leaves with all these
     * boardings: one left behind would keep them on board.
     *
     * @param who.passenger The boarding that staff saw. Another device may have taken it back since, or its ticket
     *     may be gone: the guest is the one of this boarding or of this ticket.
     */
    async function remove(who: { passenger: Boarding } | { bookingId: string }): Promise<void> {
        await notifyInTurn(
            async () => {
                const [passengers, voyages] = await Promise.all([
                    readyCollection('passengers').toArrayWhenReady(),
                    readyCollection('voyages').toArrayWhenReady(),
                ]);

                const leaving = passengers.filter((passenger) =>
                    'bookingId' in who
                        ? passenger.booking_id === who.bookingId
                        : passenger.id === who.passenger.id || isSamePerson(passenger, who.passenger),
                );
                if (leaving.length === 0) {
                    throw new UserFacingError(
                        t(
                            'passenger' in who
                                ? 'programsControl.passengerAlreadyRemoved'
                                : 'programsControl.checkInAlreadyUndone',
                        ),
                    );
                }

                for (const passenger of leaving) {
                    const voyage = voyages.find((row) => row.id === passenger.voyage_id) ?? null;
                    assertPossible(
                        'passenger' in who
                            ? voyageActionBlock(voyage, 'removePassenger', passenger)
                            : voyageActionBlock(voyage, 'undoCheckIn'),
                    );
                }

                for (const { id } of leaving) {
                    await writeLocally('passengers', (rows) => rows.delete(id));
                }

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
    async function releaseSeats({ currentCard, ticketIds }: CurrentCard & { ticketIds: string[] }): Promise<void> {
        if (ticketIds.length === 0) {
            return;
        }

        await notifyInTurn(
            async () => {
                const card = await currentCard();
                if (card !== null) {
                    const voyage = findTripVoyage(
                        await readyCollection('voyages').toArrayWhenReady(),
                        String(card.trip.id),
                    );
                    const moment = { trip: card.trip, nowMs: Date.now() };
                    assertPossible(voyageActionBlock(voyage, 'releaseSeats', moment));
                }

                const expectedIds = (card?.pendingTickets ?? [])
                    .map(({ id }) => id)
                    .filter((id) => ticketIds.includes(id));
                if (expectedIds.length === 0) {
                    throw new UserFacingError(t('programsControl.releaseSeatsNobodyLeft'));
                }

                const releasedAt = new Date().toISOString();
                await writeLocally('booking_tickets', (bookingTickets) =>
                    bookingTickets.update(expectedIds, (drafts) => {
                        for (const draft of drafts) {
                            draft.released_at = releasedAt;
                        }
                    }),
                );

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
        currentCard,
        boards,
        ...sale
    }: Omit<WalkInBookingUpsertInput, 'tripId'> & CurrentCard & { boards: boolean }): Promise<void> {
        /** Read again to board: the tickets of the sale are then on it. */
        async function savedCard(): Promise<ControlPanelTripCardModel> {
            const card = await currentCard();
            if (card === null) {
                throw new UserFacingError(t('programsControl.walkInTripGone'));
            }
            return card;
        }

        await notifyInTurn(
            async () => {
                const card = await savedCard();
                const tripId = String(card.trip.id);
                const voyages = await readyCollection('voyages').toArrayWhenReady();
                assertPossible(voyageActionBlock(findTripVoyage(voyages, tripId), 'addBooking'));
                const soldCount = Object.values(sale.ticketQuantities).reduce((sum, quantity) => sum + quantity, 0);
                if (!hasSeatsForTickets(card.seats, soldCount)) {
                    throw new UserFacingError(t('programsControl.capacityFull'));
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
                    await writeBoarding({ card: await savedCard(), bookingId, tickets });
                } catch (error: unknown) {
                    // Staff who read only the reason, or the general « try again », would sell a second time.
                    const reason = describeError(error, '');
                    throw new UserFacingError(t('programsControl.walkInNotCheckedIn', { reason }), { cause: error });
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
