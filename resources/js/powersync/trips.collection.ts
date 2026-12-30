import { defineAppPowerSyncCollection } from "./collection-defaults";
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { powerSyncCollectionNullableIsoDate } from "../validation/zod-fields";
import { appTripsPowerSyncTable } from "./app.powersync-schema";

export const tripsSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    product_id: z.string().nullable().default(null),
    scheduled_departure_at: powerSyncCollectionNullableIsoDate(),
    /** Copied from the slot of the template day, as JSON: see `parseTripTicketConstraints()`. */
    ticket_setup: z.string().nullable().default(null),
});

export const createTripsCollection = defineAppPowerSyncCollection(
    "trips",
    (local) => powerSyncCollectionOptions({ ...local, table: appTripsPowerSyncTable, schema: tripsSchema }),
    [(row) => row.id, (row) => row.program_id, (row) => row.product_id],
);
