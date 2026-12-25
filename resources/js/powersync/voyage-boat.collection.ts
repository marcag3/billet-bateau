import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appVoyageBoatPowerSyncTable } from "./app.powersync-schema";

export const voyageBoatSchema = z.object({
    id: z.string(),
    voyage_id: z.string().nullable().default(null),
    boat_id: z.string().nullable().default(null),
});

export const createVoyageBoatCollection = defineAppPowerSyncCollection(
    "voyage_boat",
    (local) => powerSyncCollectionOptions({ ...local, table: appVoyageBoatPowerSyncTable, schema: voyageBoatSchema }),
    [(row) => row.id, (row) => row.voyage_id],
);
