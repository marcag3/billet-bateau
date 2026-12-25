import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appCheckInsPowerSyncTable } from "./app.powersync-schema";

export const checkInsSchema = z.object({
    id: z.string(),
    booking_id: z.string().nullable().default(null),
    voyage_id: z.string().nullable().default(null),
    notes: z.string().nullable().default(null),
});

export const createCheckInsCollection = defineAppPowerSyncCollection(
    "check_ins",
    (local) => powerSyncCollectionOptions({ ...local, table: appCheckInsPowerSyncTable, schema: checkInsSchema }),
    [(row) => row.id, (row) => row.voyage_id, (row) => row.booking_id],
);
