import { DEFAULT_PROGRAM_TIMEZONE } from '../../composables/useTimezoneOptions';
import type { ProgramOutput } from '../../powersync/programs.collection';
import type { FormChanges } from '../../utilities/form-changes';
import type {
    ProgramCreateFormValues,
    ProgramEditFormValues,
} from './programs.validation';

export type ProgramFormSubmitPayload = {
    values: ProgramCreateFormValues | ProgramEditFormValues;
    bookingQuestions: string[];
    /** What changed in a saved program, whose row may have changed since. */
    changes: FormChanges<ProgramCreateFormValues | ProgramEditFormValues>;
    /** Undefined when they did not change. */
    changedBookingQuestions: string[] | undefined;
};

export function programToFormValues(p: ProgramOutput): ProgramEditFormValues {
    return {
        name: String(p.name ?? '').trim(),
        description: typeof p.description === 'string' ? p.description : '',
        themeColor:
            typeof p.theme_color === 'string' && p.theme_color.length > 0
                ? String(p.theme_color).trim()
                : '#08758A',
        slug: String(p.slug ?? '')
            .trim()
            .toLowerCase(),
        startDate:
            typeof p.start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.start_date)
                ? p.start_date
                : '',
        endDate:
            typeof p.end_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.end_date)
                ? p.end_date
                : '',
        emailSignature: typeof p.email_signature === 'string' ? String(p.email_signature) : '',
        timezone:
            typeof p.timezone === 'string' && p.timezone.trim().length > 0
                ? String(p.timezone).trim()
                : DEFAULT_PROGRAM_TIMEZONE,
        isActive: p.is_active ?? true,
        line1: p.line_1 ?? '',
        line2: p.line_2 ?? '',
        city: p.city ?? '',
        postalCode: p.postal_code ?? '',
        country: p.country ?? '',
    } satisfies ProgramEditFormValues;
}

const textOrNull = (text: string): string | null => text.trim() || null;

/** The columns of each field of the form, to save what changed. The questions are not one of its fields. */
export const PROGRAM_COLUMNS = {
    name: (name) => ({ name }),
    description: (text) => ({ description: textOrNull(text) }),
    themeColor: (color) => ({ theme_color: color }),
    slug: (slug) => ({ slug }),
    isActive: (isActive) => ({ is_active: isActive ? 1 : 0 }),
    startDate: (date) => ({ start_date: date }),
    endDate: (date) => ({ end_date: date }),
    emailSignature: (text) => ({ email_signature: textOrNull(text) }),
    timezone: (timezone) => ({ timezone }),
    line1: (text) => ({ line_1: textOrNull(text) }),
    line2: (text) => ({ line_2: textOrNull(text) }),
    city: (text) => ({ city: textOrNull(text) }),
    postalCode: (text) => ({ postal_code: textOrNull(text) }),
    country: (text) => ({ country: textOrNull(text) }),
} satisfies { [K in keyof ProgramEditFormValues]: (value: ProgramEditFormValues[K]) => object };
