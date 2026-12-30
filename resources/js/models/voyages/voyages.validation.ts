import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { zRequiredTrimmedString, zTrimmedString } from '../../validation/zod-fields';

export type Translator = (key: string) => string;

type VoyageAdminFormRules = {
    /** False for a voyage that has no trip any more. */
    isTripRequired: boolean;
};

export function createVoyageAdminFormZodSchema(t: Translator, { isTripRequired }: VoyageAdminFormRules) {
    return z.object({
        tripId: isTripRequired
            ? zRequiredTrimmedString(t('programsControlAdmin.tripRequired'))
            : zTrimmedString(),
        waterRouteId: zRequiredTrimmedString(t('programsControlAdmin.waterRouteRequired')),
        scheduledDepartureAt: z.string().nullable(),
        startedAt: z.string().nullable(),
        arrivedAt: z.string().nullable(),
        boatIds: z.array(z.string()),
        guideIds: z.array(z.string()),
    });
}

export type VoyageAdminFormValues = z.infer<
    ReturnType<typeof createVoyageAdminFormZodSchema>
>;

export function createVoyageAdminFormSchema(t: Translator, rules: VoyageAdminFormRules) {
    return toTypedSchema(createVoyageAdminFormZodSchema(t, rules));
}
