import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection';
import { z } from 'zod';
import { appTemplateDayDatesPowerSyncTable } from './app.powersync-schema';

export const templateDayDatesSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    template_day_id: z.string().nullable().default(null),
    service_date: z.string().transform((v) => new Date(v)).nullable().default(null),
});

export const createTemplateDayDatesCollection = defineAppPowerSyncCollection(
    'template_day_dates',
    (local) => powerSyncCollectionOptions({ ...local, table: appTemplateDayDatesPowerSyncTable, schema: templateDayDatesSchema }),
    [(row) => row.id],
);
