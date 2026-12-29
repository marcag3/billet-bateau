import { describe, expect, it } from 'vitest';
import serverEn from '../../../../lang/en.json';
import serverFr from '../../../../lang/fr.json';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';

/** Prefixes of the keys that the code builds at runtime, each with the file that does it. */
const DYNAMIC_KEY_PREFIXES = [
    'sync.notices.types.', // AppUploadNoticeItem.vue
    'sync.notices.operations.', // AppUploadNoticeItem.vue
    'sync.announcements.', // useChangeAnnouncement.ts
];

/** Spellings that are never right in French: the common words of the app without their accents, and « walk-in ». */
const FRENCH_MISSPELLINGS =
    /\b(acces|apres|capacite|creer|creneaux?|depart|details|donnees|etat|etre|journees?|modeles?|reessaye[rz]|reservations?|selectionne[rz]|televerser|walk-?ins?)\b/gi;

/** Formats, types and names of columns: they mean nothing to staff and guests. */
const TECHNICAL_WORDS =
    /\b(geojson|linestring|coordinates|json|ulid|uuid|patch|array|object|string|integer|objet)\b|\w_\w|:(table|op)\b/i;

type Messages = { [key: string]: string | Messages };

function messageKeys(messages: Messages, prefix = ''): string[] {
    return Object.entries(messages).flatMap(([key, value]) =>
        typeof value === 'string' ? [prefix + key] : messageKeys(value, `${prefix}${key}.`),
    );
}

function messageTexts(messages: Messages): string[] {
    return Object.values(messages).flatMap((value) =>
        typeof value === 'string' ? [value] : messageTexts(value),
    );
}

function messagePairs(french: Messages, english: Messages): { fr: string; en: string }[] {
    return Object.entries(french).flatMap(([key, value]) => {
        const other = english[key];
        return typeof value === 'string'
            ? [{ fr: value, en: String(other) }]
            : messagePairs(value, other as Messages);
    });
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

    it('spells the common French words with their accents', () => {
        expect(messageTexts(fr).join('\n').match(FRENCH_MISSPELLINGS) ?? []).toEqual([]);
    });

    it('never names a format or a column, which mean nothing to staff and guests', () => {
        const texts = [
            ...messageTexts(fr),
            ...messageTexts(en),
            /** A key is itself the text of one language. */
            ...Object.entries(serverFr).flat(),
            ...Object.entries(serverEn).flat(),
        ];
        expect(texts.filter((text) => TECHNICAL_WORDS.test(text))).toEqual([]);
    });

    it('says « embarquer » for a check-in in French, and keeps « enregistrer » for saving', () => {
        const pairs = [
            ...messagePairs(fr, en),
            ...Object.entries(serverFr).map(([english, french]) => ({ fr: french, en: english })),
        ];
        const checkIns = pairs.filter((pair) => /\bcheck(ed|s|ing)?[- ]?ins?\b/i.test(pair.en));

        expect(checkIns.length).toBeGreaterThan(20);
        /** « Enregistrer et embarquer » saves a sale and boards the guest. */
        const isBoth = (pair: { fr: string; en: string }): boolean =>
            /\bsaved?\b/i.test(pair.en) && /embarqu/i.test(pair.fr);
        expect(checkIns.filter((pair) => /enregistr/i.test(pair.fr) && !isBoth(pair))).toEqual([]);
    });
});
