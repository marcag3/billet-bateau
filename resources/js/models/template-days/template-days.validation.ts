import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { NAME_MAX_LENGTH, zRequiredName } from '../../validation/zod-fields';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

function createTemplateDayZodSchema(t: Translator) {
    return z.object({
        name: zRequiredName(t('templateDaysList.nameRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH })),
    });
}

export type TemplateDayFormValues = z.infer<ReturnType<typeof createTemplateDayZodSchema>>;

export function createTemplateDayFormSchema(t: Translator) {
    return toTypedSchema(createTemplateDayZodSchema(t));
}
