import { defineAppPowerSyncCollection } from './collection-defaults';
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection';
import { z } from 'zod';
import { appProgramUserPowerSyncTable } from './app.powersync-schema';

export const programUserSchema = z.object({
    id: z.string(),
    program_id: z.string().nullable().default(null),
    user_id: z.string().nullable().default(null),
    role: z.string().nullable().default(null),
});

export type ProgramUserOutput = z.output<typeof programUserSchema>;

export const createProgramUserCollection = defineAppPowerSyncCollection(
    'program_user',
    (local) => powerSyncCollectionOptions({ ...local, table: appProgramUserPowerSyncTable, schema: programUserSchema }),
    [(row) => row.id, (row) => row.program_id],
);
