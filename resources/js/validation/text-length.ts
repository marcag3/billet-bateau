/**
 * Counted like the server does: without the spaces around the text, and an emoji is one character, while it is two in
 * `length`.
 */
export function characterCount(text: string): number {
    return Array.from(text.trim()).length;
}

/**
 * Rule of a Quasar field, for a form without a schema.
 *
 * @param savedText What the record already has, accepted as it is: it may be older than the limit.
 */
export function maxLengthRule(
    max: number,
    t: (key: string, named: Record<string, unknown>) => string,
    savedText = '',
): (value: unknown) => true | string {
    return (value) => {
        const text = String(value ?? '');
        return characterCount(text) <= max || text === savedText || t('common.tooLong', { max });
    };
}
