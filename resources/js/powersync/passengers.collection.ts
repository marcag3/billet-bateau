import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from "@tanstack/powersync-db-collection";
import { z } from "zod";
import { appPassengersPowerSyncTable } from "./app.powersync-schema";

export const passengersSchema = z.object({
    id: z.string(),
    voyage_id: z.string().nullable().default(null),
    name: z.string().nullable().default(null),
    booking_id: z.string().nullable().default(null),
    booking_ticket_id: z.string().nullable().default(null),
    check_in_id: z.string().nullable().default(null),
    notes: z.string().nullable().default(null),
});

export type PassengerOutput = z.output<typeof passengersSchema>;

export const createPassengersCollection = defineAppPowerSyncCollection(
    "passengers",
    (local) => powerSyncCollectionOptions({ ...local, table: appPassengersPowerSyncTable, schema: passengersSchema }),
    [(row) => row.id, (row) => row.voyage_id, (row) => row.booking_ticket_id],
);
