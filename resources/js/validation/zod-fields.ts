import { z } from 'zod';

/**
 * Normalize unknown UI/input values to string before Zod parsing.
 */
export function coerceStringInput(raw: unknown): string {
    return typeof raw === 'string' ? raw : String(raw ?? '');
}

/**
 * Parse optional non-negative integers from form controls (empty → null, invalid → null).
 * Accepts numbers or digit strings; rejects negatives and non-finite values.
 */
export function parseOptionalNonNegativeInt(raw: unknown): number | null {
    if (raw === null || raw === undefined || raw === '') {
        return null;
    }
    const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
    if (!Number.isFinite(n) || n < 0) {
        return null;
    }
    return n;
}

/**
 * Parse required positive integers (empty / non-finite / below 1 → null).
 */
export function parsePositiveInt(raw: unknown): number | null {
    if (raw === null || raw === undefined || raw === '') {
        return null;
    }
    const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
    if (!Number.isFinite(n) || n < 1) {
        return null;
    }
    return n;
}

/**
 * Required non-empty string after trim.
 */
export function zRequiredTrimmedString(requiredMessage: string): z.ZodString {
    return z.string().trim().min(1, requiredMessage);
}

/**
 * Required trimmed string, lowercased for persistence (e.g. URL slugs).
 */
export function zLowercaseSlug(requiredMessage: string) {
    return zRequiredTrimmedString(requiredMessage).transform((s) => s.toLowerCase());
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
    return z.email().safeParse(value).success;
}

/**
 * Trimmed email for auth-style forms.
 */
export function zTrimmedEmail(requiredMessage: string, emailMessage: string) {
    return z.string().trim().min(1, requiredMessage).pipe(z.email(emailMessage));
}

/**
 * Optional trimmed email: empty or missing input becomes null; non-empty must be valid.
 */
export function zOptionalTrimmedEmail(invalidMessage: string) {
    return z
        .string()
        .trim()
        .max(255)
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

const OPTIONAL_PHONE_PATTERN = /^[+\d\s().-]+$/;

/**
 * Optional trimmed phone: empty or missing input becomes null; non-empty must match soft phone chars.
 */
export function zOptionalTrimmedPhone(invalidMessage: string) {
    return z
        .string()
        .trim()
        .max(40)
        .superRefine((value, context) => {
            if (value !== '' && !OPTIONAL_PHONE_PATTERN.test(value)) {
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
