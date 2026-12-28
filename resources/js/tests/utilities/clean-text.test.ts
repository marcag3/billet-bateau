import { describe, expect, it } from 'vitest';
import fixture from '../../../../tests/Fixtures/clean-text-cases.json';
import { cleanPhone, cleanText } from '../../utilities/clean-text';

// The server answers the same to each case: see `tests/Feature/CleanInputTest.php`.
describe('clean-text', () => {
    it.each(fixture.cases)('cleans $name', ({ pasted, text, phone }) => {
        expect(cleanText(pasted)).toBe(text);
        expect(cleanPhone(pasted)).toBe(phone);
    });
});
