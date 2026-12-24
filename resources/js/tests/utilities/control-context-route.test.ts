import { describe, expect, it } from 'vitest';
import type { LocationQuery } from 'vue-router';
import { controlContextNamedRoute, readControlDayView } from '../../utilities/control-context-route';

function mockRoute(query: LocationQuery = {}) {
    return { params: { programId: 'prog-1' }, query } as never;
}

describe('controlContextNamedRoute', () => {
    it('builds a named route of the same program', () => {
        expect(
            controlContextNamedRoute(mockRoute(), 'control.voyages.edit', { voyageId: 'v-1' }),
        ).toEqual({
            name: 'control.voyages.edit',
            params: { programId: 'prog-1', voyageId: 'v-1' },
            query: {},
        });
    });

    it('carries the day and the filters, but not what belongs to one page', () => {
        const route = mockRoute({
            date: '2026-07-04',
            allDates: '1',
            finishedTrips: '1',
            tab: 'list',
        });

        expect(controlContextNamedRoute(route, 'control.voyages.list').query).toEqual({
            date: '2026-07-04',
            allDates: '1',
            finishedTrips: '1',
        });
    });

    it('leaves an invalid date behind', () => {
        const route = mockRoute({ date: '2026-02-31' });

        expect(controlContextNamedRoute(route, 'control.voyages.list').query).toEqual({});
    });
});

describe('readControlDayView', () => {
    it('reads a real date', () => {
        expect(readControlDayView({ date: '2028-02-29' }).dateYmd).toBe('2028-02-29');
    });

    it.each([
        ['an impossible date', '2026-02-31'],
        ['another format', '04/07/2026'],
        ['a date and time', '2026-07-04T10:00'],
        ['text', 'demain'],
        ['an empty value', ''],
        ['no value', null],
        ['a repeated parameter', ['2026-07-04', '2026-07-05']],
    ])('follows today for %s', (_case, date) => {
        expect(readControlDayView({ date }).dateYmd).toBeNull();
    });

    it('turns a filter on only for the value 1', () => {
        const off = { dateYmd: null, showAllDates: false, showFinishedTrips: false };

        expect(readControlDayView({})).toEqual(off);
        expect(readControlDayView({ allDates: '0', finishedTrips: ['1', '1'] })).toEqual(off);
    });
});
