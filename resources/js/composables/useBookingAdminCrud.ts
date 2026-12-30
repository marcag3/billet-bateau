import { useI18n } from 'vue-i18n';
import { monotonicFactory, ulid } from 'ulid';
import type { BookingEditFormValues, BookingTicketRowValues } from '../models/bookings/bookings.validation';
import { readyCollection, writeLocally, type SavedChange, type WriteRow } from '../powersync/local-writes';
import { bookingActionBlock, bookingSituation } from '../utilities/booking-actions';
import { applyChanges, type FormChanges } from '../utilities/form-changes';
import { UserFacingError } from '../utilities/user-facing-error';
import { useChangeAnnouncement } from './useChangeAnnouncement';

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

/** The server clears the last one too: staff who move or restore a booking vouch for the guest. */
const RESTORED = { deleted_at: null, cancelled_by: null, confirmation_expires_at: null };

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
    const { t } = useI18n();
    const { saveAndAnnounce } = useChangeAnnouncement();

    /**
     * Saves what staff changed in the form of a booking.
     *
     * @param restores Whether it was cancelled. In the same change: the upload then sends one entry for the booking.
     */
    function updateBooking(
        write: WriteRow,
        bookingId: string,
        changes: FormChanges<BookingEditFormValues>,
        { restores = false } = {},
    ): void {
        write('bookings', (bookings) =>
            bookings.update(bookingId, (draft) => {
                applyChanges(draft, changes, {
                    tripId: (trip_id) => (trip_id === draft.trip_id ? {} : { trip_id, confirmation_expires_at: null }),
                    contact_name: (contact_name) => ({ contact_name }),
                    contact_email: (contact_email) => ({ contact_email: normalizeOptionalEmail(contact_email) }),
                    contact_phone: (contact_phone) => ({ contact_phone: normalizeOptionalPhone(contact_phone) }),
                });
                if (restores) {
                    Object.assign(draft, RESTORED);
                }
            }),
        );
    }

    function restoreBooking(write: WriteRow, bookingId: string): void {
        write('bookings', (bookings) => bookings.update(bookingId, (draft) => void Object.assign(draft, RESTORED)));
    }

    /** Staff confirm for a guest who has not confirmed their email address. */
    function confirmBooking(write: WriteRow, bookingId: string): void {
        write('bookings', (bookings) =>
            bookings.update(bookingId, (draft) => {
                draft.confirmation_expires_at = null;
            }),
        );
    }

    /**
     * Reads the rows again: while the question was open, the trip may have left, a guest may have boarded, or
     * another device may have cancelled the booking. The error says why not.
     */
    async function assertCanCancel(bookingId: string, action: 'cancel' | 'delete'): Promise<void> {
        const [bookingRows, ticketRows, passengerRows, voyageRows] = await Promise.all([
            readyCollection('bookings').toArrayWhenReady(),
            readyCollection('booking_tickets').toArrayWhenReady(),
            readyCollection('passengers').toArrayWhenReady(),
            readyCollection('voyages').toArrayWhenReady(),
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
            throw new UserFacingError(t(block));
        }
    }

    /** @param isEmailAnnounced Whether staff read that the guest gets an email: the server warns them when it cannot leave. */
    async function cancelBooking(
        bookingId: string,
        { isEmailAnnounced }: { isEmailAnnounced: boolean },
    ): Promise<SavedChange> {
        await assertCanCancel(bookingId, 'cancel');

        const metadata = isEmailAnnounced ? { is_email_announced: true } : undefined;
        // Shown once saved, like a deletion: the button that asked stays when the device refuses it.
        return writeLocally('bookings', (bookings) =>
            bookings.update(bookingId, { metadata, optimistic: false }, (draft) => {
                draft.deleted_at = softDeleteTimestamp();
                draft.cancelled_by = 'staff';
            }),
        );
    }

    /** A booking without a ticket. */
    async function deleteBooking(bookingId: string): Promise<SavedChange> {
        await assertCanCancel(bookingId, 'delete');
        return cancelBooking(bookingId, { isEmailAnnounced: false });
    }

    async function insertBookingTicket(bookingId: string, input: BookingTicketUpsertInput): Promise<SavedChange> {
        return writeLocally('booking_tickets', (bookingTickets) =>
            bookingTickets.insert(newBookingTicket(nextTicketId(), bookingId, input)),
        );
    }

    /** Saves what staff changed in the form of a ticket. */
    function updateBookingTicket(write: WriteRow, ticketId: string, changes: FormChanges<BookingTicketRowValues>): void {
        write('booking_tickets', (bookingTickets) =>
            bookingTickets.update(ticketId, (draft) =>
                applyChanges(draft, changes, {
                    ticketTypeId: (ticket_type_id) => ({ ticket_type_id }),
                    name: (name) => ({ name }),
                    email: (email) => ({ email: normalizeOptionalEmail(email) }),
                    country: (country) => ({ country: country.toUpperCase() }),
                }),
            ),
        );
    }

    /** @param customFieldMap Every answer: those that staff did not change come from the row. */
    function updateTicketAnswers(write: WriteRow, ticketId: string, customFieldMap: Record<string, string>): void {
        write('booking_tickets', (bookingTickets) =>
            bookingTickets.update(ticketId, (draft) => {
                draft.custom_fields = JSON.stringify(customFieldMap);
            }),
        );
    }

    /** A booking moved to another trip reserves its seats there again. */
    function clearSeatReleases(write: WriteRow, ticketIds: string[]): void {
        if (ticketIds.length === 0) {
            return;
        }

        write('booking_tickets', (bookingTickets) =>
            bookingTickets.update(ticketIds, (drafts) => {
                for (const draft of drafts) {
                    draft.released_at = null;
                }
            }),
        );
    }

    /** Not the last ticket: cancel the booking instead, which keeps it, so the cancelled seat is still counted. */
    async function removeBookingTicket(ticketId: string): Promise<SavedChange> {
        return writeLocally('booking_tickets', (bookingTickets) => bookingTickets.delete(ticketId));
    }

    function createWalkInBooking(write: WriteRow, input: WalkInBookingUpsertInput): WalkInBookingIds {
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

        write('bookings', (bookings) =>
            bookings.insert({
                id: bookingId,
                program_id: input.programId.trim(),
                trip_id: input.tripId.trim(),
                contact_name: input.contactName.trim(),
                contact_email: normalizeOptionalEmail(input.contactEmail),
                contact_phone: normalizeOptionalPhone(input.contactPhone),
                deleted_at: null,
            }),
        );
        write('booking_tickets', (bookingTickets) => bookingTickets.insert(tickets));

        return { bookingId, ticketIds: tickets.map(({ id }) => id) };
    }

    async function cancelWalkInBooking(...args: Parameters<typeof cancelBooking>): Promise<void> {
        await saveAndAnnounce(
            () => cancelBooking(...args),
            {
                kind: 'cancelled',
                done: t('programsControl.bookingCancelled'),
                errorGeneric: t('programsControl.errorGeneric'),
            },
        );
    }

    return {
        updateBooking,
        restoreBooking,
        confirmBooking,
        cancelBooking,
        deleteBooking,
        insertBookingTicket,
        updateBookingTicket,
        updateTicketAnswers,
        clearSeatReleases,
        removeBookingTicket,
        createWalkInBooking,
        cancelWalkInBooking,
    };
}
