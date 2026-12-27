import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import {
    NAME_MAX_LENGTH,
    zRequiredName,
    zRequiredPassword,
    zTrimmedEmail,
} from '../validation/zod-fields';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

function createProfileZodSchema(t: Translator) {
    return z.object({
        name: zRequiredName(t('profile.validationRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH })),
        email: zTrimmedEmail(
            t('profile.validationRequired'),
            t('profile.validationEmail'),
        ),
        currentPassword: z.string().optional(),
    });
}

export type ProfileFormValues = z.infer<ReturnType<typeof createProfileZodSchema>>;

export function createProfileFormSchema(t: Translator) {
    return toTypedSchema(createProfileZodSchema(t));
}

function createChangePasswordZodSchema(t: Translator) {
    return z
        .object({
            currentPassword: zRequiredPassword(t('profile.validationRequired')),
            password: zRequiredPassword(t('profile.validationRequired')),
            passwordConfirmation: zRequiredPassword(t('profile.validationRequired')),
        })
        .refine((data) => data.password === data.passwordConfirmation, {
            message: t('profile.passwordMismatch'),
            path: ['passwordConfirmation'],
        });
}

export type ChangePasswordFormValues = z.infer<
    ReturnType<typeof createChangePasswordZodSchema>
>;

export function createChangePasswordFormSchema(t: Translator) {
    return toTypedSchema(createChangePasswordZodSchema(t));
}
