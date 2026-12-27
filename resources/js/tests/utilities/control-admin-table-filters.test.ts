import { describe, expect, it } from 'vitest';
import {
    filterRowsByCheckIn,
    filterRowsBySearch,
    filterRowsByVoyageStatus,
} from '../../utilities/control-admin-table-filters';

describe('control-admin-table-filters', () => {
    it('filterRowsBySearch returns all rows when search is empty', () => {
        const rows = [{ name: 'Alice' }, { name: 'Bob' }];
        expect(filterRowsBySearch(rows, '', [(row) => row.name])).toEqual(rows);
        expect(filterRowsBySearch(rows, '   ', [(row) => row.name])).toEqual(rows);
    });

    it('filterRowsBySearch matches case-insensitively across fields', () => {
        const rows = [
            { name: 'Alice', email: 'alice@example.com' },
            { name: 'Bob', email: 'bob@example.com' },
        ];

        expect(
            filterRowsBySearch(rows, 'ALICE', [
                (row) => row.name,
                (row) => row.email,
            ]),
        ).toEqual([rows[0]]);

        expect(
            filterRowsBySearch(rows, 'example', [(row) => row.email]),
        ).toEqual(rows);
    });

    it('filterRowsBySearch ignores accents, in the search and in the rows', () => {
        const rows = [{ name: 'Hélène' }, { name: 'Helene' }, { name: 'Bob' }];

        expect(filterRowsBySearch(rows, 'helene', [(row) => row.name])).toEqual([rows[0], rows[1]]);
        expect(filterRowsBySearch(rows, 'HÉLÈNE', [(row) => row.name])).toEqual([rows[0], rows[1]]);
    });

    it.each([
        ['a no-break space', '\u00a0'],
        ['a narrow no-break space', '\u202f'],
        ['two spaces', '  '],
    ])('filterRowsBySearch reads %s as a space, in the search and in the rows', (_kind, space) => {
        const typed = { name: 'Jean Tremblay', phone: '438 555-0100', departure: '14 h 30' };
        const pasted = { name: `Jean${space}Tremblay`, phone: `438${space}555-0100`, departure: `14${space}h${space}30` };
        const rows = [typed, pasted, { name: 'Bob', phone: '514 555-0199', departure: '9 h' }];
        const find = (text: string) =>
            filterRowsBySearch(rows, text, [(row) => row.name, (row) => row.phone, (row) => row.departure], (row) => row.phone);

        for (const text of ['438 555', 'jean tremblay', '14 h']) {
            expect(find(text)).toEqual([typed, pasted]);
            expect(find(text.replaceAll(' ', space))).toEqual([typed, pasted]);
        }
    });

    describe('filterRowsBySearch by phone number', () => {
        const guest = { name: 'Julie', phone: '+15145550100', departure: '25 déc. 2026, 14:30' };
        const find = (text: string, rows = [guest]) =>
            filterRowsBySearch(rows, text, [(row) => row.name, (row) => row.phone, (row) => row.departure], (row) => row.phone);

        it.each([
            '514 555-0100',
            '(514) 555-0100',
            '514.555.0100',
            '1 514 555 0100',
            '+1 (514) 555-0100',
            '555-0100',
            '5145550100',
            ' 514 555-01',
        ])('finds the number typed « %s »', (text) => {
            expect(find(text)).toEqual([guest]);
        });

        it('finds a number stored with separators and without its country code', () => {
            const row = { ...guest, phone: '(514) 555-0100' };

            expect(find('+1 514 555 0100', [row])).toEqual([row]);
        });

        it.each(['514 555-0199', '55 01', '11 h', '15:14', 'Julie 514 555-0100', '514 555-0100 x'])(
            'does not find « %s »',
            (text) => {
                expect(find(text)).toEqual([]);
            },
        );

        it.each(['2026-12-25', '25-12-2026', '25.12.2026', '2026 12 25'])('does not read the date « %s » as a number', (text) => {
            const rows = [{ ...guest, phone: '+12026122500' }, { ...guest, phone: '+12512202600' }, { ...guest, phone: '+15202612250' }];

            expect(find(text, rows)).toEqual([]);
        });

        it('compares the number with the phone only', () => {
            expect(find('555-0100', [{ ...guest, name: '5550100', phone: '' }])).toEqual([]);
        });

        it('still finds the text on screen', () => {
            expect(find('14:30')).toEqual([guest]);
            expect(find('25 déc')).toEqual([guest]);
            expect(find('0100')).toEqual([guest]);
        });
    });

    it('filterRowsByVoyageStatus returns all rows when no statuses selected', () => {
        const rows = [
            { status: 'draft' },
            { status: 'ready' },
        ];

        expect(filterRowsByVoyageStatus(rows, [])).toEqual(rows);
        expect(filterRowsByVoyageStatus(rows, null)).toEqual(rows);
    });

    it('filterRowsByVoyageStatus keeps only matching statuses', () => {
        const rows = [
            { id: '1', status: 'draft' },
            { id: '2', status: 'ready' },
            { id: '3', status: 'cancelled' },
        ];

        expect(filterRowsByVoyageStatus(rows, ['ready', 'cancelled'])).toEqual([
            rows[1],
            rows[2],
        ]);
    });

    it('filterRowsByCheckIn returns all rows when no states selected', () => {
        const rows = [
            { isCheckedIn: true },
            { isCheckedIn: false },
        ];

        expect(filterRowsByCheckIn(rows, [])).toEqual(rows);
        expect(filterRowsByCheckIn(rows, null)).toEqual(rows);
    });

    it('filterRowsByCheckIn keeps only matching check-in states', () => {
        const rows = [
            { id: '1', isCheckedIn: true },
            { id: '2', isCheckedIn: false },
            { id: '3', isCheckedIn: true },
        ];

        expect(filterRowsByCheckIn(rows, ['not_checked_in'])).toEqual([rows[1]]);
        expect(filterRowsByCheckIn(rows, ['checked_in', 'not_checked_in'])).toEqual(rows);
    });
});
