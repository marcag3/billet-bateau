import { defineAppPowerSyncCollection } from "./collection-defaults";
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appProductsPowerSyncTable } from "./app.powersync-schema";

export const productsSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    boat_type_id: z.string().nullable().default(null),
    water_route_id: z.string().nullable().default(null),
    capacity: z.number().int().min(0, "Capacity cannot be negative").nullable().default(null),
    name: z.string().nullable().default(null),
    description: z.string().nullable().default(null),
    banner_object_key: z.string().nullable().default(null),
    banner_mime_type: z.string().nullable().default(null),
    banner_size_bytes: z.number().int().nullable().default(null),
    banner_etag: z.string().nullable().default(null),
    banner_uploaded_at: z.string().nullable().default(null),
});

export type ProductOutput = z.output<typeof productsSchema>;

export const createProductsCollection = defineAppPowerSyncCollection(
    "products",
    (local) => powerSyncCollectionOptions({ ...local, table: appProductsPowerSyncTable, schema: productsSchema }),
    [(row) => row.id, (row) => row.program_id, (row) => row.boat_type_id, (row) => row.water_route_id],
);
