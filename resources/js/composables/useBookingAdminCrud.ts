import { useI18n } from 'vue-i18n';
import { monotonicFactory, ulid } from 'ulid';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { writeTogether } from '../powersync/write-together';
import { bookingActionBlock, bookingSituation } from '../utilities/booking-actions';
import { useNotifyAsyncAction } from './useNotifyAsyncAction';

export type BookingUpsertInput = {
    programId: string;
    tripId: string;
    contactName: string;
    contactEmail: string | null;
    contactPhone: string | null;
    deletedAt?: string | null;
};

function softDeleteTimestamp(): string {
    return new Date().toISOString();
}

export type BookingTicketUpsertInput = {
    ticketTypeId: string;
    name: string;
    email: string | null;
    country: string;
    customFieldMap: Record<string, string>;
};

export type WalkInBookingUpsertInput = {
    programId: string;
    tripId: string;
    ticketQuantities: Record<string, number>;
    contactName: string;
    contactEmail: string | null;
    contactPhone: string | null;
    country: string;
    customFieldMap: Record<string, string>;
};

type WalkInBookingIds = { bookingId: string; ticketIds: string[] };

function normalizeOptionalEmail(email: string | null): string | null {
    const trimmed = String(email ?? '').trim();

    return trimmed === '' ? null : trimmed;
}

function normalizeOptionalPhone(phone: string | null): string | null {
    const trimmed = String(phone ?? '').trim();

    return trimmed === '' ? null : trimmed;
}

function newBookingTicket(id: string, bookingId: string, input: BookingTicketUpsertInput) {
    return {
        id,
        booking_id: bookingId,
        ticket_type_id: input.ticketTypeId.trim(),
        name: input.name.trim(),
        email: normalizeOptionalEmail(input.email),
        country: input.country.trim().toUpperCase(),
        custom_fields: JSON.stringify(input.customFieldMap),
        waiver_confirmation_id: null,
    };
}

/** In the order of the calls, even within a millisecond: tickets are listed by id. */
const nextTicketId = monotonicFactory();

export function useBookingAdminCrud() {
    const powersync = getAppPowerSyncContext();
    const { t } = useI18n();
    const { runWithNotify } = useNotifyAsyncAction();

    async function updateBooking(
        bookingId: string,
        input: Partial<BookingUpsertInput>,
    ): Promise<void> {
        const bookingsCol = powersync.collections.bookings.value;
        if (!bookingsCol) {
            throw new Error('Collections not ready.');
        }

        await bookingsCol.update(bookingId, (draft) => {
            const isMoved =
                input.tripId != null && input.tripId.trim() !== String(draft.trip_id ?? '').trim();
            if (isMoved || input.deletedAt === null) {
                // The server does the same: staff who move or restore a booking vouch for the guest.
                draft.confirmation_expires_at = null;
            }
            if (input.programId != null) {
                draft.program_id = input.programId.trim();
            }
            if (input.tripId != null) {
                draft.trip_id = input.tripId.trim();
            }
            if (input.contactName != null) {
                draft.contact_name = input.contactName.trim();
            }
            if (input.contactEmail !== undefined) {
                draft.contact_email = normalizeOptionalEmail(input.contactEmail);
            }
            if (input.contactPhone !== undefined) {
                draft.contact_phone = normalizeOptionalPhone(input.contactPhone);
            }
            if (input.deletedAt !== undefined) {
                draft.deleted_at = input.deletedAt;
                draft.cancelled_by = input.deletedAt == null ? null : 'staff';
            }
        }).isPersisted.promise;

        void powersync.refreshOutboxSnapshot();
    }

    /** Staff confirm for a guest who has not confirmed their email address. */
    async function confirmBooking(bookingId: string): Promise<void> {
        const bookingsCol = powersync.collections.bookings.value;
        if (!bookingsCol) {
            throw new Error('Collections not ready.');
        }

        await bookingsCol.update(bookingId, (draft) => {
            draft.confirmation_expires_at = null;
        }).isPersisted.promise;

        void powersync.refreshOutboxSnapshot();
    }

    /**
     * Reads the rows again: while the question was open, the trip may have left, a guest may have boarded, or
     * another device may have cancelled the booking. The error says why not.
     */
    async function assertCanCancel(bookingId: string, action: 'cancel' | 'delete'): Promise<void> {
        const { bookings, booking_tickets: ticketsRef, passengers, voyages } = powersync.collections;
        if (!bookings.value || !ticketsRef.value || !passengers.value || !voyages.value) {
            throw new Error('Collections not ready.');
        }
        const [bookingRows, ticketRows, passengerRows, voyageRows] = await Promise.all([
            bookings.value.toArrayWhenReady(),
            ticketsRef.value.toArrayWhenReady(),
            passengers.value.toArrayWhenReady(),
            voyages.value.toArrayWhenReady(),
        ]);
        const situation = bookingSituation(bookingId, {
            bookings: bookingRows,
            tickets: ticketRows,
            passengers: passengerRows,
            voyages: voyageRows,
        });
        const block =
            situation === null ? 'programsControlAdmin.bookingNotFound' : bookingActionBlock(situation, action);
        if (block !== null) {
            throw new Error(t(block));
        }
    }

    /** @param isEmailAnnounced Whether staff read that the guest gets an email: the server warns them when it cannot leave. */
    async function cancelBooking(bookingId: string, { isEmailAnnounced = false } = {}): Promise<void> {
        const bookingsCol = powersync.collections.bookings.value;
        if (!bookingsCol) {
            throw new Error('Collections not ready.');
        }

        await assertCanCancel(bookingId, 'cancel');

        const metadata = isEmailAnnounced ? { is_email_announced: true } : undefined;
        await bookingsCol.update(bookingId, { metadata }, (draft) => {
            draft.deleted_at = softDeleteTimestamp();
            draft.cancelled_by = 'staff';
        }).isPersisted.promise;

        void powersync.refreshOutboxSnapshot();
    }

    /** A booking without a ticket. */
    async function deleteBooking(bookingId: string): Promise<void> {
        await assertCanCancel(bookingId, 'delete');
        await cancelBooking(bookingId);
    }

    async function insertBookingTicket(
        bookingId: string,
        input: BookingTicketUpsertInput,
    ): Promise<string> {
        const ticketsCol = powersync.collections.booking_tickets.value;
        if (!ticketsCol) {
            throw new Error('Collections not ready.');
        }

        const ticketId = nextTicketId();
        await ticketsCol
            .insert(newBookingTicket(ticketId, bookingId, input))
            .isPersisted.promise;

        void powersync.refreshOutboxSnapshot();
        return ticketId;
    }

    async function updateBookingTicket(
        ticketId: string,
        input: Partial<BookingTicketUpsertInput>,
    ): Promise<void> {
        const ticketsCol = powersync.collections.booking_tickets.value;
        if (!ticketsCol) {
            throw new Error('Collections not ready.');
        }

        await ticketsCol.update(ticketId, (draft) => {
            if (input.ticketTypeId != null) {
                draft.ticket_type_id = input.ticketTypeId.trim();
            }
            if (input.name != null) {
                draft.name = input.name.trim();
            }
            if (input.email !== undefined) {
                draft.email = normalizeOptionalEmail(input.email);
            }
            if (input.country != null) {
                draft.country = input.country.trim().toUpperCase();
            }
            if (input.customFieldMap != null) {
                draft.custom_fields = JSON.stringify(input.customFieldMap);
            }
        }).isPersisted.promise;

        void powersync.refreshOutboxSnapshot();
    }

    /** A booking moved to another trip reserves its seats there again. */
    async function clearSeatReleases(ticketIds: string[]): Promise<void> {
        const ticketsCol = powersync.collections.booking_tickets.value;
        if (!ticketsCol) {
            throw new Error('Collections not ready.');
        }
        if (ticketIds.length === 0) {
            return;
        }

        await ticketsCol.update(ticketIds, (drafts) => {
            for (const draft of drafts) {
                draft.released_at = null;
            }
        }).isPersisted.promise;

        void powersync.refreshOutboxSnapshot();
    }

    async function removeBookingTicket(
        ticketId: string,
        bookingId: string,
        ticketsForBookingCount: number,
    ): Promise<void> {
        // The last ticket stays on the cancelled booking, so the cancelled seat is still counted.
        if (ticketsForBookingCount <= 1) {
            await cancelBooking(bookingId);
            return;
        }

        const ticketsCol = powersync.collections.booking_tickets.value;
        if (!ticketsCol) {
            throw new Error('Collections not ready.');
        }

        await ticketsCol.delete(ticketId).isPersisted.promise;

        void powersync.refreshOutboxSnapshot();
    }

    /** Without a notice: it throws when the booking is not saved, and then nothing of it is. */
    async function createWalkInBooking(input: WalkInBookingUpsertInput): Promise<WalkInBookingIds> {
        const bookingsCol = powersync.collections.bookings.value;
        const ticketsCol = powersync.collections.booking_tickets.value;
        const database = powersync.powerSyncDbRef.value;
        if (!bookingsCol || !ticketsCol || !database) {
            throw new Error('Collections not ready.');
        }

        const bookingId = ulid();
        const tickets = Object.entries(input.ticketQuantities).flatMap(([ticketTypeId, quantity]) =>
            Array.from({ length: Math.max(0, Math.floor(Number(quantity))) }, () =>
                newBookingTicket(nextTicketId(), bookingId, {
                    ticketTypeId,
                    name: input.contactName,
                    email: input.contactEmail,
                    country: input.country,
                    customFieldMap: input.customFieldMap,
                }),
            ),
        );

        await writeTogether(database, () => [
            bookingsCol.insert({
                id: bookingId,
                program_id: input.programId.trim(),
                trip_id: input.tripId.trim(),
                contact_name: input.contactName.trim(),
                contact_email: normalizeOptionalEmail(input.contactEmail),
                contact_phone: normalizeOptionalPhone(input.contactPhone),
                deleted_at: null,
            }),
            ticketsCol.insert(tickets),
        ]);

        void powersync.refreshOutboxSnapshot();
        return { bookingId, ticketIds: tickets.map(({ id }) => id) };
    }

    async function cancelWalkInBooking(...args: Parameters<typeof cancelBooking>): Promise<void> {
        await runWithNotify(
            async () => {
                await cancelBooking(...args);
            },
            {
                successMessage: t('programsControl.bookingCancelled'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return {
        updateBooking,
        confirmBooking,
        cancelBooking,
        deleteBooking,
        insertBookingTicket,
        updateBookingTicket,
        clearSeatReleases,
        removeBookingTicket,
        createWalkInBooking,
        cancelWalkInBooking,
    };
}
