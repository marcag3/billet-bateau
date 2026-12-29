import { z } from 'zod';
import type { CreatedBookingPayload } from '../models/public-booking/public-booking.types';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const sentBookingRequestSchema = z.object({
    /** Secret that names the request. */
    token: z.string(),
    name: z.string(),
    email: z.string(),
    /** Email of the customer account in use, null without one, absent while unknown. */
    account: z.string().nullable().optional(),
});

/** A request to book, and who sent it. */
export type SentBookingRequest = z.infer<typeof sentBookingRequestSchema>;

const keptPublicBookingSchema = z.object({
    /** Email of the customer account in use, null without one, absent while unknown. */
    account: z.string().nullable().optional(),
    tripId: z.string(),
    /** By ticket type id. */
    ticketQuantities: z.record(z.string(), z.number()),
    contact: z.object({
        contact_name: z.string(),
        contact_email: z.string(),
        contact_phone: z.string(),
        country: z.string(),
    }),
    /** By question: their order may change. */
    answers: z.record(z.string(), z.string()),
    /** Contact fields and questions that the guest filled, chose or erased. Absent from an older version of the page. */
    changedFields: z.array(z.string()).optional(),
    /** The one that no booking answered to yet, null without one. Absent from an older version of the page. */
    sentRequest: sentBookingRequestSchema.nullable().optional(),
    /** Those made since the tab was opened, for their final page. */
    bookings: z.array(
        z.custom<CreatedBookingPayload>(
            (value) =>
                isRecord(value) &&
                typeof value.id === 'string' &&
                typeof value.contact_email === 'string' &&
                isRecord(value.summary),
        ),
    ),
});

/** What a guest did on the page of a program. The browser forgets it with the tab. */
export type KeptPublicBooking = z.infer<typeof keptPublicBookingSchema>;

const storageKey = (programId: string): string => `public-booking:${programId}`;

/** Null when there is nothing, or nothing readable. */
export function readKeptPublicBooking(programId: string): KeptPublicBooking | null {
    try {
        return keptPublicBookingSchema.parse(JSON.parse(sessionStorage.getItem(storageKey(programId)) ?? 'null'));
    } catch {
        return null;
    }
}

/** The page works without it when the browser refuses to keep anything. */
export function keepPublicBooking(programId: string, kept: KeptPublicBooking): void {
    try {
        sessionStorage.setItem(storageKey(programId), JSON.stringify(kept));
    } catch {
        // Private mode, or no space left.
    }
}
