import { defineAppPowerSyncCollection } from "./collection-defaults";
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appTripsPowerSyncTable } from "./app.powersync-schema";

export const tripsSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    product_id: z.string().nullable().default(null),
    scheduled_departure_at: z.string().transform((v) => new Date(v)).nullable().default(null),
    /** Copied from the slot of the template day, as JSON: see `parseTripTicketConstraints()`. */
    ticket_setup: z.string().nullable().default(null),
});

export const createTripsCollection = defineAppPowerSyncCollection(
    "trips",
    (local) => powerSyncCollectionOptions({ ...local, table: appTripsPowerSyncTable, schema: tripsSchema }),
    [(row) => row.id, (row) => row.program_id, (row) => row.product_id],
);
