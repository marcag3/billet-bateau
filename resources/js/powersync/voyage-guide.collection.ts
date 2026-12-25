import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appVoyageGuidePowerSyncTable } from "./app.powersync-schema";

export const voyageGuideSchema = z.object({
    id: z.string(),
    voyage_id: z.string().nullable().default(null),
    guide_id: z.string().nullable().default(null),
});

export const createVoyageGuideCollection = defineAppPowerSyncCollection(
    "voyage_guide",
    (local) => powerSyncCollectionOptions({ ...local, table: appVoyageGuidePowerSyncTable, schema: voyageGuideSchema }),
    [(row) => row.id, (row) => row.voyage_id],
);
