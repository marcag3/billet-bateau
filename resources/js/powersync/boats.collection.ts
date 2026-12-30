import { defineAppPowerSyncCollection } from "./collection-defaults";
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection';
import { z } from 'zod';
import { appBoatsPowerSyncTable } from './app.powersync-schema';

export const boatsSchema = z.object({
    id: z.string(),
    boat_type_id: z.string().nullable().default(null),
    program_id: z.string().nullable().default(null),
    name: z.string().min(1, "Boat name is required").nullable().default(null),
    capacity: z.number().int().min(0, "Capacity cannot be negative").nullable().default(null),
    notes: z.string().nullable().default(null),
    retired_at: z.string().nullable().default(null),
});

export const createBoatsCollection = defineAppPowerSyncCollection(
    'boats',
    (local) => powerSyncCollectionOptions({ ...local, table: appBoatsPowerSyncTable, schema: boatsSchema }),
    [(row) => row.id, (row) => row.program_id, (row) => row.boat_type_id],
);
