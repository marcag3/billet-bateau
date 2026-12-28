/** U+200C and U+200D write some languages and join some emojis, and the last ones make the flag of Scotland. */
const INVISIBLE = /(?!\u200C|\u200D|[\u{E0020}-\u{E007F}])\p{Cf}/gu;

/** The spaces of the server, which has more than `trim()`: blank letters, and joiners with nothing to join. */
const BLANK = '(?:[\\s\\u0085\\u115F\\u1160\\u200C\\u2065\\u2800\\u3164\\uFFA0\\u{1D159}\\u{E0020}]|\\u034F|\\u17B4|\\u17B5|\\u200D)';
/** The lookbehind keeps it fast on a long run of spaces inside a text. */
const BLANK_ENDS = new RegExp(`^${BLANK}+|(?<!${BLANK})${BLANK}+$`, 'gu');

/**
 * A text as it is saved: without the spaces around it, nor the invisible characters that come with a pasted one, such as
 * the direction marks of a contacts app. Same result as `App\Support\CleanText`.
 */
export function cleanText(text: string): string {
    return text.replace(INVISIBLE, '').replace(BLANK_ENDS, '');
}

/**
 * A phone number as it is saved: also with an ordinary character for each one that looks like it, such as the dash or
 * the dot of a web page, or the full-width digits of a Japanese keyboard.
 */
export function cleanPhone(phone: string): string {
    return cleanText(
        phone
            .replace(/\p{Cf}/gu, '')
            .replace(/[\p{Pd}\u2212]/gu, '-')
            .replace(/[\u00B7\u2022]/g, '.')
            .replace(/[\uFF01-\uFF5E]/g, (fullWidth) => fullWidth.normalize('NFKC')),
    );
}
