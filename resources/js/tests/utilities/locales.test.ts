import { describe, expect, it } from 'vitest';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';

/** Prefixes of the keys that the code builds at runtime, each with the file that does it. */
const DYNAMIC_KEY_PREFIXES = [
    'sync.notices.types.', // AppUploadNoticeItem.vue
    'sync.notices.operations.', // AppUploadNoticeItem.vue
    'sync.notices.rejected', // upload-results.ts
    'sync.notices.warned', // upload-results.ts
];

type Messages = { [key: string]: string | Messages };

function messageKeys(messages: Messages, prefix = ''): string[] {
    return Object.entries(messages).flatMap(([key, value]) =>
        typeof value === 'string' ? [prefix + key] : messageKeys(value, `${prefix}${key}.`),
    );
}

const sourceCode = Object.values(
    import.meta.glob<string>(
        [
            '../../**/*.{ts,vue}',
            '!../../{actions,routes,tests,wayfinder}/**',
            '!../../utilities/locales/**',
        ],
        { query: '?raw', import: 'default', eager: true },
    ),
).join('\n');

function isUsed(key: string): boolean {
    return (
        DYNAMIC_KEY_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
        ["'", '"', '`'].some((quote) => sourceCode.includes(quote + key + quote))
    );
}

describe('locales', () => {
    it('has the same keys in English and in French', () => {
        expect(messageKeys(fr).sort()).toEqual(messageKeys(en).sort());
    });

    it('has no key that the code never uses', () => {
        expect(messageKeys(en).filter((key) => !isUsed(key))).toEqual([]);
    });
});
