import { expect, it } from 'vitest';
import { toProgramDraftPatch } from '../../models/programs/program-form';
import { createEmptyProgramEditFormValues } from '../../models/programs/programs.validation';

const values = createEmptyProgramEditFormValues();

it('leaves the questions out of the upload when they did not change: PostgreSQL writes the same list otherwise', () => {
    const saved = '["Repas ?", "Allergies ?"]';

    expect(toProgramDraftPatch(values, ['Repas ?', 'Allergies ?'], saved).booking_questions).toBe(saved);
    expect(toProgramDraftPatch(values, [], null).booking_questions).toBeNull();
    expect(toProgramDraftPatch(values, ['Allergies ?', 'Repas ?'], saved).booking_questions).toBe('["Allergies ?","Repas ?"]');
});
