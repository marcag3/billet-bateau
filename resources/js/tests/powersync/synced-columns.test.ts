import { describe, expect, it } from 'vitest';
import syncConfig from '../../../../deploy/config/powersync/sync-config.yaml?raw';
import { appPowerSyncSchema } from '../../powersync/app.powersync-schema';

/** Columns each stream query selects, by table. */
function syncedColumns(): Record<string, string[]> {
    const queries = [...syncConfig.slice(syncConfig.indexOf('\nstreams:')).matchAll(/- \|\n\s+SELECT\s+([\s\S]*?)\s+FROM (\w+)/g)];

    return Object.fromEntries(
        queries.map(([, columns, table]) => [
            table,
            columns.split(/,\s*(?![^(]*\))/).map(selectedName).sort(),
        ]),
    );
}

/** `ST_AsGeoJSON(trace) AS trace` → `trace`, `bookings.id` → `id`. */
function selectedName(column: string): string {
    const alias = column.match(/\bAS\s+(\w+)$/i);

    return alias?.[1] ?? column.trim().split('.').at(-1) ?? '';
}

/** Columns of the Zod schema each `*.collection.ts` exports, by table. */
function collectionColumns(): Record<string, string[]> {
    const modules = import.meta.glob<Record<string, unknown>>('../../powersync/*.collection.ts', { eager: true });

    return Object.fromEntries(
        Object.entries(modules).map(([path, exports]) => {
            const table = path.split('/').at(-1)!.replace('.collection.ts', '').replaceAll('-', '_');
            const schema = Object.entries(exports).find(([name]) => name.endsWith('Schema'))?.[1];

            return [table, Object.keys((schema as { shape: object }).shape).sort()];
        }),
    );
}

function clientColumns(): Record<string, string[]> {
    return Object.fromEntries(
        Object.entries(appPowerSyncSchema.props).filter(([, definition]) => !definition.localOnly).map(([table, definition]) => [
            table,
            ['id', ...definition.columns.map((column) => column.name)].sort(),
        ]),
    );
}

describe('synced columns', () => {
    it('match between the sync streams and the client schema', () => {
        expect(clientColumns()).toEqual(syncedColumns());
    });

    it('make a schema that PowerSync accepts: it only warns, at each start', () => {
        expect(() => appPowerSyncSchema.validate()).not.toThrow();
    });

    it('match between the sync streams and the collections', () => {
        expect(collectionColumns()).toEqual(syncedColumns());
    });
});
