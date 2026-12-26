import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection';
import { z } from 'zod';
import { appTemplateDaysPowerSyncTable } from './app.powersync-schema';

export const templateDaysSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    name: z.string().min(1, 'Template day name is required').nullable().default(null),
});

export type TemplateDayOutput = z.output<typeof templateDaysSchema>;

export const createTemplateDaysCollection = defineAppPowerSyncCollection(
    'template_days',
    (local) => powerSyncCollectionOptions({ ...local, table: appTemplateDaysPowerSyncTable, schema: templateDaysSchema }),
    [(row) => row.id],
);
