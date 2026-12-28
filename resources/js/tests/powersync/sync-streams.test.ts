import { describe, expect, it } from 'vitest';
import syncConfig from '../../../../deploy/config/powersync/sync-config.yaml?raw';

const withoutComments = syncConfig.replace(/^\s*#.*$/gm, '');

function between(start: string, end?: string): string {
    const from = withoutComments.indexOf(start);
    expect(from, `${start} in sync-config.yaml`).toBeGreaterThan(-1);

    return withoutComments.slice(from + start.length, end === undefined ? undefined : withoutComments.indexOf(end, from));
}

function oneLine(sql: string): string {
    return sql.replace(/\s+/g, ' ').trim();
}

/** The table that the query syncs, and all that follows its name: joins and filters. */
function filtersOf(stream: string): string[][] {
    return stream.split('- |').slice(1).map(oneLine).map((query) => {
        const [, table, rest] = query.match(/ FROM (\w+) (.*)/) ?? [];

        return [table ?? query, rest ?? ''];
    });
}

/**
 * PowerSync stops the whole sync of an account whose lookups return more than 1000 rows, and counts them again for
 * each stream, each open program and each group of queries.
 */
describe('sync streams', () => {
    it('look up the open program alone, and only for its members', () => {
        expect(oneLine(between('  opened_program_id: |', '\nstreams:'))).toBe(
            "SELECT program_id FROM program_user WHERE user_id = auth.user_id() AND program_id = subscription.parameter('program_id')",
        );
    });

    it('filter each query of a program on this lookup and on a mark of its own rows, without a join that would add a lookup per row', () => {
        const marked = ['voyages', 'voyage_boat', 'voyage_guide'];
        const filters = filtersOf(between('\n  program_scope:'));

        expect(filters.length).toBeGreaterThan(0);
        for (const [table, filter] of filters) {
            const mark = marked.includes(table) ? ` AND ${table}.deleted_at IS NULL` : '';

            expect(filter, table).toBe(`WHERE ${table}.program_id IN opened_program_id${mark}`);
        }
    });

    it('list the programs of an account once', () => {
        const filters = filtersOf(between('\n  user_scope:', '\n  program_scope:'));

        expect(filters.filter(([, filter]) => filter !== 'WHERE user_id = auth.user_id()')).toEqual([
            ['programs', 'WHERE id IN member_program_ids'],
        ]);
        expect(oneLine(between('  member_program_ids: |', '  opened_program_id: |'))).toBe(
            'SELECT program_id FROM program_user WHERE user_id = auth.user_id()',
        );
    });
});
