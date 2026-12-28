import { characterCount } from '../validation/text-length';
import { cleanText } from './clean-text';

/**
 * Parses program booking_questions from PowerSync JSON text or array storage.
 */
export function parseProgramBookingQuestions(raw: unknown): string[] {
    if (Array.isArray(raw)) {
        return parseBookingQuestionsInput(raw.filter((question) => typeof question === 'string'));
    }

    if (typeof raw !== 'string' || raw.trim().length === 0) {
        return [];
    }

    try {
        const parsed = JSON.parse(raw) as unknown;

        return Array.isArray(parsed) ? parseProgramBookingQuestions(parsed) : [];
    } catch {
        return [];
    }
}

/**
 * Normalizes repeater rows into a unique, clean question list, as `App\Support\BookingQuestions::list()` does.
 */
export function parseBookingQuestionsInput(raw: string[]): string[] {
    return Array.from(
        new Set(
            raw
                .map(cleanText)
                .filter((line) => line.length > 0),
        ),
    );
}

/** Same limits as `App\Support\BookingQuestions`. */
export const MAX_BOOKING_QUESTIONS = 20;
export const MAX_BOOKING_QUESTION_LENGTH = 255;

/** Same limit as `App\Data\Programs\PublicBookingStoreData`, for the guests only: the server has none for staff. */
export const GUEST_ANSWER_MAX_LENGTH = 255;

export function areSameBookingQuestions(one: string[], other: string[]): boolean {
    return JSON.stringify(one) === JSON.stringify(other);
}

export type BookingQuestionIssue = 'tooLong' | 'tooMany';

/**
 * What the server would refuse, by index of the row. Questions left as they were saved are accepted: they may be
 * older than the limits.
 */
export function findBookingQuestionIssues(rows: string[], savedQuestions: string[]): Record<number, BookingQuestionIssue> {
    const questions = parseBookingQuestionsInput(rows);
    const issues: Record<number, BookingQuestionIssue> = {};
    if (areSameBookingQuestions(questions, parseBookingQuestionsInput(savedQuestions))) {
        return issues;
    }

    rows.forEach((row, index) => {
        const question = cleanText(row);
        if (questions.indexOf(question) >= MAX_BOOKING_QUESTIONS) {
            issues[index] = 'tooMany';
        } else if (characterCount(question) > MAX_BOOKING_QUESTION_LENGTH) {
            issues[index] = 'tooLong';
        }
    });

    return issues;
}

/**
 * Parses booking_tickets.custom_fields from PowerSync JSON text or object storage.
 */
export function parseBookingTicketCustomFields(raw: unknown): Record<string, string> {
    let parsed: unknown = raw;

    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed.length === 0) {
            return {};
        }

        try {
            parsed = JSON.parse(trimmed) as unknown;
        } catch {
            return {};
        }
    }

    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
    }

    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
        const question = cleanText(key);
        if (question.length === 0) {
            continue;
        }

        result[question] = cleanText(String(value ?? ''));
    }

    return result;
}

export type BookingCustomAnswersValidation = {
    errors: Record<number, string>;
    customFieldMap: Record<string, string> | null;
};

/**
 * Validates admin/public booking custom question answers against configured program questions.
 *
 * @param input.maxLength Without one, an answer may have any length.
 */
export function validateBookingCustomAnswers(input: {
    questions: string[];
    answers: string[];
    maxLength?: number;
    t: (key: string, params?: Record<string, string | number>) => string;
}): BookingCustomAnswersValidation {
    const { questions, answers, maxLength = Infinity, t } = input;
    const errors: Record<number, string> = {};
    const customFieldMap: Record<string, string> = {};

    questions.forEach((question, index) => {
        const answer = cleanText(String(answers[index] ?? ''));
        if (answer.length === 0) {
            errors[index] = t('publicBooking.customAnswerRequired', { question });
        } else if (characterCount(answer) > maxLength) {
            errors[index] = t('common.tooLong', { max: maxLength });
        } else {
            customFieldMap[question] = answer;
        }
    });

    if (Object.keys(errors).length > 0) {
        return { errors, customFieldMap: null };
    }

    if (questions.length === 0) {
        return { errors, customFieldMap: {} };
    }

    return { errors, customFieldMap };
}

/**
 * Builds parallel answer array from a custom-field map and configured question order.
 */
export function customAnswersFromFieldMap(
    questions: string[],
    customFieldMap: Record<string, string>,
): string[] {
    // A question may be named « constructor ».
    return questions.map((question) => (Object.hasOwn(customFieldMap, question) ? customFieldMap[question] : ''));
}
