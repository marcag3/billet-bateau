import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import {
    EMAIL_MAX_LENGTH,
    NAME_MAX_LENGTH,
    zRequiredName,
    zRequiredPassword,
    zTrimmedEmail,
} from '../validation/zod-fields';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

function createProfileZodSchema(t: Translator, isChangingEmail: () => boolean) {
    return z.object({
        name: zRequiredName(t('profile.validationRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH })),
        email: zTrimmedEmail(
            t('profile.validationRequired'),
            t('profile.validationEmail'),
            t('common.tooLong', { max: EMAIL_MAX_LENGTH }),
        ),
        // A rule of the field, not of the object: it applies while another field has an error too.
        currentPassword: z.string().refine((value) => value !== '' || !isChangingEmail(), t('profile.validationRequired')),
    });
}

export type ProfileFormValues = z.infer<ReturnType<typeof createProfileZodSchema>>;

/** @param isChangingEmail The server then asks for the current password. */
export function createProfileFormSchema(t: Translator, isChangingEmail: () => boolean) {
    return toTypedSchema(createProfileZodSchema(t, isChangingEmail));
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
