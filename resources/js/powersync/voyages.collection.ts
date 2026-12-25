import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appVoyagesPowerSyncTable } from "./app.powersync-schema";
import { powerSyncCollectionNullableIsoDate } from '../validation/zod-fields';

export const voyagesSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    user_id: z.string().nullable().default(null),
    trip_id: z.string().nullable().default(null),
    water_route_id: z.string().nullable().default(null),
    scheduled_departure_at: powerSyncCollectionNullableIsoDate(),
    started_at: powerSyncCollectionNullableIsoDate(),
    arrived_at: powerSyncCollectionNullableIsoDate(),
    status: z.string().nullable().default(null),
    cancelled_from_status: z.string().nullable().default(null),
    cancellation_reason: z.string().nullable().default(null),
});

export type VoyageOutput = z.output<typeof voyagesSchema>;

export const createVoyagesCollection = defineAppPowerSyncCollection(
    "voyages",
    (local) => powerSyncCollectionOptions({ ...local, table: appVoyagesPowerSyncTable, schema: voyagesSchema }),
    [(row) => row.id, (row) => row.program_id, (row) => row.trip_id],
);
