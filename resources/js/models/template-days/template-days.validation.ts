import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { zRequiredTrimmedString } from '../../validation/zod-fields';

export type Translator = (key: string) => string;

function createTemplateDayZodSchema(t: Translator) {
    return z.object({
        name: zRequiredTrimmedString(t('templateDaysList.nameRequired')),
    });
}

export type TemplateDayFormValues = z.infer<ReturnType<typeof createTemplateDayZodSchema>>;

export function createTemplateDayFormSchema(t: Translator) {
    return toTypedSchema(createTemplateDayZodSchema(t));
}
