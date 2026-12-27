import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import {
    NAME_MAX_LENGTH,
    WHOLE_NUMBER_MAX,
    zRequiredName,
    zRequiredWholeNumber,
    type SavedNumbers,
} from '../../validation/zod-fields';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

/**
 * Boat or boat-type name field — trim + required (shared i18n key with boat-types form).
 */
export function boatEntityNameSchema(t: Translator) {
    return zRequiredName(t('boatsList.nameRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH }));
}

const boatTypeIdValueSchema = z.preprocess(
    (v) => (v == null || v === '' ? null : String(v)),
    z.string().nullable(),
);

function createBoatCreateZodSchema(t: Translator, saved?: SavedNumbers<'capacity'>) {
    return z.object({
        name: boatEntityNameSchema(t),
        capacity: zRequiredWholeNumber(
            0,
            t('boatsList.capacityRequired'),
            t('common.wholeNumberFromZero'),
            t('common.tooLarge', { max: WHOLE_NUMBER_MAX }),
            () => saved?.()?.capacity,
        ),
        notes: z.string(),
        boatTypeId: boatTypeIdValueSchema,
    });
}

export type BoatCreateFormValues = z.infer<ReturnType<typeof createBoatCreateZodSchema>>;

/**
 * Create-boat form — same payload shape as createBoatRow.
 */
export function createBoatCreateFormSchema(t: Translator, saved?: SavedNumbers<'capacity'>) {
    return toTypedSchema(createBoatCreateZodSchema(t, saved));
}
