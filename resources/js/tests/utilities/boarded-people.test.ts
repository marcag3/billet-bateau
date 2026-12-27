import { expect, it } from 'vitest';
import { boardedPeople } from '../../utilities/boarded-people';

const boarding = (id: string, booking_ticket_id: string | null = null) => ({ id, booking_ticket_id });

it('is one person for each ticket, with the smallest id whatever the order of the rows', () => {
    const rows = [boarding('p3', 't1'), boarding('p2', 't2'), boarding('p1', 't1')];

    expect(boardedPeople(rows)).toEqual([boarding('p1', 't1'), boarding('p2', 't2')]);
    expect(boardedPeople([...rows].reverse())).toEqual([boarding('p1', 't1'), boarding('p2', 't2')]);
});

it('never merges the guests without a ticket', () => {
    expect(boardedPeople([boarding('p1'), boarding('p2'), boarding('p3', '')])).toHaveLength(3);
});
