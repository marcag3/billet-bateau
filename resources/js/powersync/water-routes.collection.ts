import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection';
import { z } from 'zod';
import { appWaterRoutesPowerSyncTable } from './app.powersync-schema';

export const waterRoutesSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    name: z.string().min(1, 'Water route name is required').nullable().default(null),
    trace: z.string().nullable().default(null),
    duration_minutes: z.number().int().min(0, 'Duration cannot be negative').nullable().default(null),
    preparation_minutes: z.number().int().min(0, 'Preparation cannot be negative').nullable().default(null),
});

export type WaterRouteOutput = z.output<typeof waterRoutesSchema>;

export const createWaterRoutesCollection = defineAppPowerSyncCollection(
    'water_routes',
    (local) => powerSyncCollectionOptions({ ...local, table: appWaterRoutesPowerSyncTable, schema: waterRoutesSchema }),
    [(row) => row.id],
);
