import { createAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appBookingsPowerSyncTable } from "./app.powersync-schema";

export const bookingsSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    trip_id: z.string().nullable().default(null),
    contact_name: z.string().nullable().default(null),
    contact_email: z.string().nullable().default(null),
    contact_phone: z.string().nullable().default(null),
    deleted_at: z.string().nullable().default(null),
    cancelled_by: z.string().nullable().default(null),
    cancelled_by_voyage_id: z.string().nullable().default(null),
    /** Set by the server when the guest answers « Je viens »; ignored in uploads. */
    attendance_confirmed_at: z.string().nullable().default(null),
    /** End of the hold while the guest confirms their email address. Uploads can only clear it. */
    confirmation_expires_at: z.string().nullable().default(null),
});

export type BookingInput = z.input<typeof bookingsSchema>;
export type BookingOutput = z.output<typeof bookingsSchema>;

export function createBookingsCollection(
    database: import("@powersync/web").PowerSyncDatabase,
    onError: (error: unknown) => void,
    onLoad?: () => void | (() => void) | Promise<void | (() => void)>,
) {
    const collection = createAppPowerSyncCollection('bookings', {
        ...powerSyncCollectionOptions({
            database,
            table: appBookingsPowerSyncTable,
            schema: bookingsSchema,
            onDeserializationError: (error) => {
                onError(error);
            },
            ...(onLoad ? { onLoad } : {}),
        }),
    });

    collection.createIndex((row) => row.id);
    collection.createIndex((row) => row.program_id);
    collection.createIndex((row) => row.trip_id);

    return collection;
}
