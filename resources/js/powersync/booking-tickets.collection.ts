import { createAppPowerSyncCollection } from "./collection-defaults";
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { zOptionalTrimmedEmail } from "../validation/zod-fields";
import { appBookingTicketsPowerSyncTable } from "./app.powersync-schema";

export const bookingTicketsSchema = z.object({
    id: z.string(),
    booking_id: z.string().nullable().default(null),
    ticket_type_id: z.string().nullable().default(null),
    name: z.string().min(1, "Name is required").nullable().default(null),
    email: zOptionalTrimmedEmail('Please enter a valid email address').nullable().default(null),
    country: z.string().nullable().default(null),
    custom_fields: z.string().nullable().default(null),
    waiver_confirmation_id: z.string().nullable().default(null),
    released_at: z.string().nullable().default(null),
});

export type BookingTicketInput = z.input<typeof bookingTicketsSchema>;
export type BookingTicketOutput = z.output<typeof bookingTicketsSchema>;

export function createBookingTicketsCollection(
    database: import("@powersync/web").PowerSyncDatabase,
    onError: (error: unknown) => void,
    onLoad?: () => void | (() => void) | Promise<void | (() => void)>,
) {
    const collection = createAppPowerSyncCollection('booking_tickets', {
        ...powerSyncCollectionOptions({
            database,
            table: appBookingTicketsPowerSyncTable,
            schema: bookingTicketsSchema,
            onDeserializationError: (error) => {
                onError(error);
            },
            ...(onLoad ? { onLoad } : {}),
        }),
    });

    collection.createIndex((row) => row.id);
    collection.createIndex((row) => row.booking_id);

    return collection;
}
