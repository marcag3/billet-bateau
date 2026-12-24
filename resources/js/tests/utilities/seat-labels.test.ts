import { describe, expect, it } from 'vitest';
import { createI18n } from 'vue-i18n';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { overbookedLabel, seatsFreeLabel, seatsTakenLabel } from '../../utilities/seat-labels';

function translator(locale: 'en' | 'fr') {
    const { t } = createI18n({ legacy: false, locale, messages: { en, fr } }).global;
    return (key: string, named: Record<string, number>, plural: number): string => t(key, named, plural);
}

const inFrench = translator('fr');
const inEnglish = translator('en');

describe('seatsTakenLabel', () => {
    it.each([
        [0, 10, '0/10 places prises', '0/10 seats taken'],
        [10, 10, '10/10 places prises', '10/10 seats taken'],
        [12, 10, '12/10 places prises', '12/10 seats taken'],
        [1, 1, '1/1 place prise', '1/1 seat taken'],
        [0, null, '0 place prise', '0 seats taken'],
        [1, null, '1 place prise', '1 seat taken'],
        [6, null, '6 places prises', '6 seats taken'],
    ])('names %s seats taken out of %s', (taken, capacity, french, english) => {
        expect(seatsTakenLabel(taken, capacity, inFrench)).toBe(french);
        expect(seatsTakenLabel(taken, capacity, inEnglish)).toBe(english);
    });
});

describe('seatsFreeLabel', () => {
    it.each([
        [7, 10, '3 places libres', '3 seats free'],
        [9, 10, '1 place libre', '1 seat free'],
        [10, 10, 'Complet', 'Full'],
        [11, 10, 'Complet (1 personne de trop)', 'Full (1 person too many)'],
        [12, 10, 'Complet (2 personnes de trop)', 'Full (2 people too many)'],
        [4, null, '', ''],
    ])('names the seats left once %s of %s are taken', (taken, capacity, french, english) => {
        expect(seatsFreeLabel(taken, capacity, inFrench)).toBe(french);
        expect(seatsFreeLabel(taken, capacity, inEnglish)).toBe(english);
    });
});

it('mentions overbooking only when people outnumber the seats', () => {
    expect(overbookedLabel(10, 10, inFrench)).toBe('');
    expect(overbookedLabel(12, 10, inFrench)).toBe('2 personnes de trop');
    expect(overbookedLabel(12, null, inFrench)).toBe('');
});
