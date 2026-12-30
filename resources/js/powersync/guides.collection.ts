import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appGuidesPowerSyncTable } from "./app.powersync-schema";

export const guidesSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    name: z.string().nullable().default(null),
    staff_user_id: z.string().nullable().default(null),
    retired_at: z.string().nullable().default(null),
});

export type GuideOutput = z.output<typeof guidesSchema>;

export const createGuidesCollection = defineAppPowerSyncCollection(
    "guides",
    (local) => powerSyncCollectionOptions({ ...local, table: appGuidesPowerSyncTable, schema: guidesSchema }),
    [(row) => row.id],
);
