import { z } from 'zod';

/**
 * Normalize unknown UI/input values to string before Zod parsing.
 */
export function coerceStringInput(raw: unknown): string {
    return typeof raw === 'string' ? raw : String(raw ?? '');
}

/**
 * A whole number typed in a form: null when empty, NaN for anything else, a fraction or a negative number included.
 * Past `Number.MAX_SAFE_INTEGER`, where digits get lost, it gives that one.
 */
export function parseWholeNumber(raw: unknown): number | null {
    const text = String(raw ?? '').trim();
    if (text === '') {
        return null;
    }
    return /^\d+$/.test(text) ? Math.min(Number(text), Number.MAX_SAFE_INTEGER) : NaN;
}

/** For the seats, minutes and tickets that staff type. Same limit as `App\Support\NumberLimits::WHOLE_NUMBER`. */
export const WHOLE_NUMBER_MAX = 9999;

/**
 * Gives the numbers that the record already has, by field of its form. They are accepted as they are: they may be
 * older than the limit.
 */
export type SavedNumbers<Field extends string> = () => Partial<Record<Field, number | null>> | null | undefined;

/**
 * Optional whole number, up to `WHOLE_NUMBER_MAX`: an empty field becomes null.
 *
 * @param savedNumber Gives the one that the record already has, as in `SavedNumbers`.
 */
export function zOptionalWholeNumber(
    min: number,
    invalidMessage: string,
    tooLargeMessage: string,
    savedNumber: () => number | null | undefined = () => null,
) {
    return z
        .preprocess(
            parseWholeNumber,
            z.number({ error: invalidMessage }).int(invalidMessage).min(min, invalidMessage).nullable(),
        )
        .refine((value) => value === null || value <= WHOLE_NUMBER_MAX || value === savedNumber(), {
            message: tooLargeMessage,
            // The rules on several fields then wait for this one.
            abort: true,
        });
}

export function zRequiredWholeNumber(
    min: number,
    requiredMessage: string,
    invalidMessage: string,
    tooLargeMessage: string,
    savedNumber?: () => number | null | undefined,
) {
    return zOptionalWholeNumber(min, invalidMessage, tooLargeMessage, savedNumber).refine(
        (value): value is number => value !== null,
        { message: requiredMessage, abort: true },
    );
}

/**
 * Required non-empty string after trim.
 */
export function zRequiredTrimmedString(requiredMessage: string): z.ZodString {
    return z.string().trim().min(1, requiredMessage);
}

/** Same limit as the server, for the names that staff give: a guest who books online has `GUEST_NAME_MAX_LENGTH`. */
export const NAME_MAX_LENGTH = 255;

export function zRequiredName(requiredMessage: string, tooLongMessage: string): z.ZodString {
    return zRequiredTrimmedString(requiredMessage).max(NAME_MAX_LENGTH, tooLongMessage);
}

/** Same limit as the server. */
export const SLUG_MAX_LENGTH = 255;

/**
 * Required trimmed string, lowercased for persistence (e.g. URL slugs).
 */
export function zLowercaseSlug(requiredMessage: string, tooLongMessage: string) {
    return zRequiredTrimmedString(requiredMessage)
        .max(SLUG_MAX_LENGTH, tooLongMessage)
        .transform((s) => s.toLowerCase());
}

/**
 * Hex color #RRGGBB (Quasar q-color format-model hex).
 */
export function zHexColorSix(invalidMessage: string): z.ZodString {
    return z.string().regex(/^#[0-9A-Fa-f]{6}$/, invalidMessage);
}

/**
 * Whether a non-empty string is a valid email (Zod 4 top-level format).
 */
export function isValidEmail(value: string): boolean {
    // eslint-disable-next-line no-restricted-syntax -- The message is dropped.
    return z.email().safeParse(value).success;
}

/** Same limit as the server. */
export const EMAIL_MAX_LENGTH = 255;

/**
 * Required trimmed email.
 */
export function zTrimmedEmail(requiredMessage: string, emailMessage: string, tooLongMessage: string) {
    return z.string().trim().min(1, requiredMessage).max(EMAIL_MAX_LENGTH, tooLongMessage).pipe(z.email(emailMessage));
}

/**
 * Optional trimmed email: empty or missing input becomes null; non-empty must be valid.
 */
export function zOptionalTrimmedEmail(invalidMessage: string, tooLongMessage: string) {
    return z
        .string()
        .trim()
        .max(EMAIL_MAX_LENGTH, tooLongMessage)
        .superRefine((value, context) => {
            if (value !== '' && !isValidEmail(value)) {
                context.addIssue({
                    code: 'custom',
                    message: invalidMessage,
                });
            }
        })
        .nullish()
        .transform((value) => value || null);
}

/** Same limit as `App\Support\GuestName::MAX_LENGTH`. */
export const GUEST_NAME_MAX_LENGTH = 80;

/** Common endings only: « St.Pierre » and « Dr.Roy » are names. Same rule as `App\Support\GuestName::hasWebAddress()`. */
const WEB_ADDRESS_PATTERN = new RegExp(
    '//|\\\\|@|www[.\u3002\uFF0E\uFF61]|[.\u3002\uFF0E\uFF61][\\p{L}\\p{N}-]+/|[.\u3002\uFF0E\uFF61]'
    + '(?:com|net|org|info|biz|edu|gov|app|dev|shop|store|site|online|website|web|page|link|click|live|top|xyz|club|tech|cloud|space|icu|xn--[a-z0-9-]+|ca|fr|uk|us|eu|de|ru|cn|io|co|me|ly|gl|gd|cc|tv|be|ch|quebec)'
    + '(?![\\p{L}\\p{N}])',
    'iu',
);

/**
 * Name of a guest who books online: a short one, without a web or email address.
 */
export function zGuestName(requiredMessage: string, tooLongMessage: string, webAddressMessage: string) {
    return zRequiredTrimmedString(requiredMessage)
        .max(GUEST_NAME_MAX_LENGTH, tooLongMessage)
        .refine((value) => !WEB_ADDRESS_PATTERN.test(value), webAddressMessage);
}

const PHONE_PATTERN = /^[+\d\s().-]{1,40}$/;

/**
 * Ten digits, or eight with the « + » of a country code. Same rule as `App\Rules\CallablePhoneNumber`.
 */
function isCallablePhone(value: string): boolean {
    return PHONE_PATTERN.test(value) && value.replace(/\D/g, '').length >= (value.includes('+') ? 8 : 10);
}

/**
 * A phone number as it is saved: without the spaces around it, nor the invisible U+FEFF that a pasted one may hold.
 */
export function cleanPhone(phone: string): string {
    return phone.replace(/\uFEFF/g, '').trim();
}

/**
 * Optional phone, cleaned: empty or missing input becomes null; non-empty must be a number that can be called.
 *
 * @param savedPhone Gives the number that the record already has, accepted as it is: it may be older than the rule.
 */
export function zOptionalTrimmedPhone(invalidMessage: string, savedPhone: () => string = () => '') {
    return z
        .string()
        .overwrite(cleanPhone)
        .superRefine((value, context) => {
            if (value !== '' && value !== cleanPhone(savedPhone()) && !isCallablePhone(value)) {
                context.addIssue({
                    code: 'custom',
                    message: invalidMessage,
                });
            }
        })
        .nullish()
        .transform((value) => value || null);
}

/**
 * Non-empty password (intentionally not trimmed).
 */
export function zRequiredPassword(requiredMessage: string): z.ZodString {
    return z.string().min(1, requiredMessage);
}

/**
 * ISO datetime stored as TEXT in PowerSync SQLite.
 * Accepts sync input (string) and in-memory rows (Date) after deserialization.
 */
export function powerSyncNullableIsoDate() {
    // eslint-disable-next-line no-restricted-syntax -- For the rows, which no form validates.
    return z
        .union([z.string(), z.date(), z.null()])
        .transform((v): Date | null => {
            if (v === null) {
                return null;
            }
            if (v instanceof Date) {
                return v;
            }
            const trimmed = v.trim();
            if (trimmed === '') {
                return null;
            }
            return new Date(trimmed);
        })
        .nullable()
        .default(null);
}

/**
 * ISO datetime for PowerSync collection schemas (SQLite TEXT input).
 * Preprocesses in-memory Date rows to ISO strings before parsing.
 */
export function powerSyncCollectionNullableIsoDate() {
    const sqliteDate = z
        .string()
        .transform((v): Date | null => {
            const trimmed = v.trim();
            if (trimmed === '') {
                return null;
            }
            return new Date(trimmed);
        })
        .nullable()
        .default(null);

    return z.preprocess(
        (raw): unknown => {
            if (raw instanceof Date) {
                return raw.toISOString();
            }
            return raw;
        },
        sqliteDate,
    ) as unknown as typeof sqliteDate;
}

/**
 * Boolean stored as INTEGER (0/1) in PowerSync SQLite.
 * Accepts sync/insert input (number) and in-memory rows (boolean) after deserialization.
 */
export function powerSyncIntegerBoolean(defaultValue: boolean) {
    // eslint-disable-next-line no-restricted-syntax -- For the rows, which no form validates.
    const sqliteBoolean = z
        .number()
        .int()
        .transform((v) => v === 1)
        .nullable()
        .default(defaultValue);

    return z.preprocess(
        (raw) => (typeof raw === 'boolean' ? (raw ? 1 : 0) : raw),
        sqliteBoolean,
    ) as unknown as typeof sqliteBoolean;
}
