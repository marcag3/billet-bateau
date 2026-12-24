import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>(['../../{components,layouts,pages}/**/*.vue'], {
    query: '?raw',
    import: 'default',
    eager: true,
});

/** ESLint asks for a name on each dialog. Only this test sees that the name points to a title. */
describe('dialogs', () => {
    it('are named by an element of the same file, whose id no other file uses', () => {
        const references = Object.entries(sources).flatMap(([file, code]) =>
            [...code.matchAll(/<(?:q-dialog|AppFormDialog)\b(?:[^>"]|"[^"]*")*?\saria-(?:labelledby|describedby)="([^"]+)"/g)].map(
                ([, id]) => ({ file, id }),
            ),
        );

        expect(references.length).toBeGreaterThan(0);
        for (const { file, id } of references) {
            const holders = Object.keys(sources).filter((name) => sources[name].includes(` id="${id}"`));
            expect(holders, id).toEqual([file]);
        }
    });
});
