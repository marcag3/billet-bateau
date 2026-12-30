import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import {
    coerceStringInput,
    NAME_MAX_LENGTH,
    SLUG_MAX_LENGTH,
    zHexColorSix,
    zLowercaseSlug,
    zRequiredName,
    zTrimmedString,
} from '../../validation/zod-fields';
import { cleanText } from '../../utilities/clean-text';
import { defaultProgramDateRange, normalizeThemeColor } from '../../utilities/program-helpers';
import { foldUnicodeForProgramSlug } from '../../utilities/program-slug';
import { DEFAULT_PROGRAM_TIMEZONE, isSupportedTimezone } from '../../composables/useTimezoneOptions';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

const isoYmd = (t: Translator) =>
    z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, t('programsCreate.validationDateYmd'));

/**
 * @param savedTimezone Gives the one that the program already has, accepted as it is: this browser may not know it.
 */
const programTimezone = (t: Translator, savedTimezone: () => string = () => '') =>
    z
        .string()
        .min(1, t('programsCreate.validationRequired'))
        .refine((value) => isSupportedTimezone(value) || value === savedTimezone(), t('programsCreate.validationTimezone'));

/** Same limit as `App\Models\Program::DESCRIPTION_MAX_LENGTH`. */
const DESCRIPTION_MAX_LENGTH = 1000;

/**
 * @param savedDescription Gives the one that the program already has, accepted as it is: it may be older than the limit.
 */
const description = (t: Translator, savedDescription: () => string = () => '') =>
    z.preprocess(
        coerceStringInput,
        zTrimmedString()
            .refine(
                (value) => value.length <= DESCRIPTION_MAX_LENGTH || value === cleanText(savedDescription()),
                t('common.tooLong', { max: DESCRIPTION_MAX_LENGTH }),
            ),
    );

/** Same limit as the server. */
const EMAIL_SIGNATURE_MAX_LENGTH = 1000;

const emailSignature = (t: Translator) =>
    z.preprocess(
        coerceStringInput,
        zTrimmedString().max(EMAIL_SIGNATURE_MAX_LENGTH, t('common.tooLong', { max: EMAIL_SIGNATURE_MAX_LENGTH })),
    );

/**
 * Program list slug field (list UI) — trim, require, lowercase.
 */
function programSlugSchema(t: Translator) {
    return zLowercaseSlug(t('programsList.slugRequired'), t('common.tooLong', { max: SLUG_MAX_LENGTH }));
}

/** Same limits as the server. */
const ADDRESS_MAX_LENGTHS = { line: 255, city: 120, postalCode: 32, country: 120 };

const addressText = (t: Translator, max: number) =>
    z.preprocess(coerceStringInput, zTrimmedString().max(max, t('common.tooLong', { max })));

/** Beside the other fields rather than in one of them: two devices may each correct a line. */
const programAddress = (t: Translator) => ({
    line1: addressText(t, ADDRESS_MAX_LENGTHS.line),
    line2: addressText(t, ADDRESS_MAX_LENGTHS.line),
    city: addressText(t, ADDRESS_MAX_LENGTHS.city),
    postalCode: addressText(t, ADDRESS_MAX_LENGTHS.postalCode),
    country: addressText(t, ADDRESS_MAX_LENGTHS.country),
});

type ProgramAddressValues = Record<keyof ReturnType<typeof programAddress>, string>;

export const EMPTY_PROGRAM_ADDRESS: ProgramAddressValues = { line1: '', line2: '', city: '', postalCode: '', country: '' };

function withProgramDateOrder<T extends z.ZodRawShape>(t: Translator, base: z.ZodObject<T>) {
    return base.superRefine((data, ctx) => {
        const rec = data as { startDate?: string; endDate?: string };
        const start = rec.startDate;
        const end = rec.endDate;
        if (
            typeof start === 'string' &&
            typeof end === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(start) &&
            /^\d{4}-\d{2}-\d{2}$/.test(end) &&
            end < start
        ) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: t('programsCreate.validationEndBeforeStart'),
                path: ['endDate'],
            });
        }
    });
}

function createProgramCreateZodSchema(t: Translator) {
    return withProgramDateOrder(
        t,
        z.object({
            name: zRequiredName(t('programsCreate.validationRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH })),
            description: description(t),
            themeColor: zHexColorSix(t('programsCreate.validationHex')),
            isActive: z.boolean(),
            startDate: isoYmd(t),
            endDate: isoYmd(t),
            timezone: programTimezone(t),
            emailSignature: emailSignature(t),
            ...programAddress(t),
        }),
    );
}

export type ProgramCreateFormValues = z.infer<ReturnType<typeof createProgramCreateZodSchema>>;

export function createEmptyProgramCreateFormValues(): ProgramCreateFormValues {
    const range = defaultProgramDateRange();
    return {
        name: '',
        description: '',
        themeColor: '#08758A',
        isActive: true,
        startDate: range.startDate,
        endDate: range.endDate,
        timezone: DEFAULT_PROGRAM_TIMEZONE,
        emailSignature: '',
        ...EMPTY_PROGRAM_ADDRESS,
    };
}

/**
 * Program create form — shapes align with createProgramWithOptionalAddress and address models.
 */
export function createProgramCreateFormSchema(t: Translator) {
    return toTypedSchema(createProgramCreateZodSchema(t));
}

type SavedProgramValues = { description: string; timezone: string };

/** @param saved Gives the values that the program already has: some may be older than a rule. */
export function createProgramEditZodSchema(t: Translator, saved?: () => SavedProgramValues | null) {
    return withProgramDateOrder(
        t,
        z.object({
            name: zRequiredName(t('programsCreate.validationRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH })),
            description: description(t, () => saved?.()?.description ?? ''),
            themeColor: z.preprocess(
                coerceStringInput,
                zHexColorSix(t('programsCreate.validationHex')).transform((hex) =>
                    normalizeThemeColor(hex),
                ),
            ),
            slug: z.preprocess((raw) => {
                const s = coerceStringInput(raw);
                const folded = foldUnicodeForProgramSlug(s).toLowerCase();
                return folded
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/(^-|-$)/g, '');
            }, programSlugSchema(t)),
            isActive: z.boolean(),
            startDate: isoYmd(t),
            endDate: isoYmd(t),
            timezone: programTimezone(t, () => saved?.()?.timezone ?? ''),
            emailSignature: emailSignature(t),
            ...programAddress(t),
        }),
    );
}

export type ProgramEditFormValues = z.infer<ReturnType<typeof createProgramEditZodSchema>>;

export function createEmptyProgramEditFormValues(): ProgramEditFormValues {
    return {
        ...createEmptyProgramCreateFormValues(),
        slug: '',
        startDate: '',
        endDate: '',
    };
}

/**
 * Program edit form — aligns with updateProgramWithOptionalAddress.
 */
export function createProgramEditFormSchema(t: Translator, saved?: () => SavedProgramValues | null) {
    return toTypedSchema(createProgramEditZodSchema(t, saved));
}
