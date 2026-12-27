import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { zRequiredWholeNumber } from '../../validation/zod-fields';
import { defaultPreparationMinutes } from '../../utilities/water-route-times';
import { isPersistableLineStringGeoJson } from '../../utilities/geojson-line-string';
import { boatEntityNameSchema, type Translator } from '../boats/boats.validation';

function createWaterRouteFormZodSchema(t: Translator) {
    const preparationInvalid = t('waterRoutesList.preparationInvalid');

    return z.object({
        name: boatEntityNameSchema(t),
        durationMinutes: zRequiredWholeNumber(
            1,
            t('waterRoutesList.durationRequired'),
            t('common.wholeNumberFromOne'),
        ),
        preparationMinutes: zRequiredWholeNumber(0, preparationInvalid, preparationInvalid),
        traceGeoJson: z.string().refine(
            (v) => {
                const trimmed = v.trim();
                if (trimmed.length === 0) {
                    return true;
                }
                return isPersistableLineStringGeoJson(trimmed);
            },
            { message: t('waterRoutesList.invalidGeoJson') },
        ),
    }).refine((route) => route.preparationMinutes < route.durationMinutes, {
        path: ['preparationMinutes'],
        message: preparationInvalid,
    });
}

export type WaterRouteFormValues = z.infer<ReturnType<typeof createWaterRouteFormZodSchema>>;

export function createEmptyWaterRouteFormValues(): WaterRouteFormValues {
    return {
        name: '',
        durationMinutes: 60,
        preparationMinutes: defaultPreparationMinutes(60),
        traceGeoJson: '',
    };
}

export function createWaterRouteFormSchema(t: Translator) {
    return toTypedSchema(createWaterRouteFormZodSchema(t));
}
