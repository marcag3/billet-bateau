import { defineAppPowerSyncCollection } from "./collection-defaults";
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { zOptionalTrimmedEmail } from "../validation/zod-fields";
import { appBookingTicketsPowerSyncTable } from "./app.powersync-schema";

export const bookingTicketsSchema = z.object({
    id: z.string(),
    booking_id: z.string().nullable().default(null),
    ticket_type_id: z.string().nullable().default(null),
    name: z.string().min(1, "Name is required").nullable().default(null),
    email: zOptionalTrimmedEmail('Please enter a valid email address', 'Email is too long').nullable().default(null),
    country: z.string().nullable().default(null),
    custom_fields: z.string().nullable().default(null),
    waiver_confirmation_id: z.string().nullable().default(null),
    released_at: z.string().nullable().default(null),
});

export type BookingTicketOutput = z.output<typeof bookingTicketsSchema>;

export const createBookingTicketsCollection = defineAppPowerSyncCollection(
    "booking_tickets",
    (local) => powerSyncCollectionOptions({ ...local, table: appBookingTicketsPowerSyncTable, schema: bookingTicketsSchema }),
    [(row) => row.id, (row) => row.booking_id],
);
