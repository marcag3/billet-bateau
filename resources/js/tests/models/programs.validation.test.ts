import { describe, expect, it } from 'vitest';
import { DEFAULT_PROGRAM_TIMEZONE } from '../../composables/useTimezoneOptions';
import { createProgramEditZodSchema } from '../../models/programs/programs.validation';

describe('Program edit schema normalization', () => {
    it('normalizes edit form fields through zod preprocess/transform rules', async () => {
        const t = (key: string) => key;
        const schema = createProgramEditZodSchema(t);

        const parsed = schema.parse({
            name: '  Harbor North  ',
            description: '  Optional description  ',
            themeColor: '#a1b2c3',
            slug: '  Bôat  Program  ',
            isActive: true,
            startDate: '2026-06-01',
            endDate: '2026-06-30',
            timezone: DEFAULT_PROGRAM_TIMEZONE,
            line1: '  123 Pier Road  ',
            line2: '  ',
            city: '  Kingston  ',
            postalCode: '  K7L 2Y7  ',
            country: '  Canada  ',
        });

        expect(parsed.name).toBe('Harbor North');
        expect(parsed.description).toBe('Optional description');
        expect(parsed.themeColor).toBe('#A1B2C3');
        expect(parsed.slug).toBe('boat-program');
        expect(parsed).toMatchObject({
            line1: '123 Pier Road',
            line2: '',
            city: 'Kingston',
            postalCode: 'K7L 2Y7',
            country: 'Canada',
        });
    });
});
