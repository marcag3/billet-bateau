import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>(
    ['../../**/*.{ts,vue}', '!../../{actions,routes,tests,wayfinder}/**'],
    { query: '?raw', import: 'default', eager: true },
);

/** Static imports, and the dynamic ones of the router. */
const VUE_IMPORT = /\b(?:from|import)\s*\(?\s*['"](\.[^'"]+\.vue)['"]/g;

function resolvePath(path: string, importer = ''): string {
    return new URL(path, new URL(importer, 'file:///js/tests/utilities/')).pathname;
}

/** The components that the file imports, without itself: a recursive component is not used for that. */
function importedComponents([file, code]: [string, string]): string[] {
    return [...code.matchAll(VUE_IMPORT)]
        .map(([, path]) => resolvePath(path, file))
        .filter((path) => path !== resolvePath(file));
}

describe('Vue components', () => {
    it('are all imported somewhere outside the tests', () => {
        const imported = new Set(Object.entries(sources).flatMap(importedComponents));
        const components = Object.keys(sources).filter((file) => file.endsWith('.vue'));

        expect(components.length).toBeGreaterThan(0);
        expect(components.filter((file) => !imported.has(resolvePath(file)))).toEqual([]);
    });
});
