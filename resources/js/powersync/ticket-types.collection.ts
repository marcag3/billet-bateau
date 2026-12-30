import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection';
import { z } from 'zod';
import { powerSyncIntegerBoolean } from '../validation/zod-fields';
import { appTicketTypesPowerSyncTable } from './app.powersync-schema';

export const ticketTypesSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    title: z.string().min(1, "Title is required").nullable().default(null),
    price_cents: z.number().int().min(0, "Price cannot be negative").nullable().default(null),
    is_pay_what_you_can: powerSyncIntegerBoolean(false),
    min_per_purchase: z.number().int().min(0, "Minimum per purchase cannot be negative").nullable().default(null),
    max_per_purchase: z.number().int().min(0, "Maximum per purchase cannot be negative").nullable().default(null),
    depends_on_ticket_type_id: z.string().nullable().default(null),
    max_per_reference_ticket: z.number().int().min(1).nullable().default(null),
});

export type TicketTypeOutput = z.output<typeof ticketTypesSchema>;

export const createTicketTypesCollection = defineAppPowerSyncCollection(
    'ticket_types',
    (local) => powerSyncCollectionOptions({ ...local, table: appTicketTypesPowerSyncTable, schema: ticketTypesSchema }),
    [(row) => row.id],
);
