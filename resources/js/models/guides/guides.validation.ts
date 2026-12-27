import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { NAME_MAX_LENGTH, zRequiredName } from '../../validation/zod-fields';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

function createGuideFormZodSchema(t: Translator) {
    return z.object({
        name: zRequiredName(t('guidesList.nameRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH })),
    });
}

export type GuideFormValues = z.infer<ReturnType<typeof createGuideFormZodSchema>>;

export function createEmptyGuideFormValues(): GuideFormValues {
    return {
        name: '',
    };
}

export function createGuideFormSchema(t: Translator) {
    return toTypedSchema(createGuideFormZodSchema(t));
}
