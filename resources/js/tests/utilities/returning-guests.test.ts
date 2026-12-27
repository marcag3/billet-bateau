import { describe, expect, it } from 'vitest';
import { findGuests, guestPresence, listGuests } from '../../utilities/returning-guests';

const TIMEZONE = 'America/Toronto';
const NOW = Date.parse('2026-08-20T16:00:00Z');

const trips = [
    { id: 'june', scheduled_departure_at: new Date('2026-06-10T15:00:00Z') },
    { id: 'july', scheduled_departure_at: new Date('2026-07-10T15:00:00Z') },
    { id: 'this-morning', scheduled_departure_at: new Date('2026-08-20T14:00:00Z') },
    { id: 'this-afternoon', scheduled_departure_at: new Date('2026-08-20T18:00:00Z') },
    { id: 'september', scheduled_departure_at: new Date('2026-09-10T15:00:00Z') },
];

let lastId = 0;
function booking(name: string | null, changes: Record<string, string | null> = {}) {
    lastId += 1;
    return {
        id: `b${lastId}`,
        program_id: 'p1',
        trip_id: 'june',
        contact_name: name,
        contact_email: null,
        contact_phone: null,
        deleted_at: null,
        confirmation_expires_at: null,
        ...changes,
    };
}

const list = (bookings: ReturnType<typeof booking>[], tickets: { booking_id: string; country: string | null }[] = []) =>
    listGuests({ programId: 'p1', bookings, tickets, trips, nowMs: NOW });
const contacts = (bookings: ReturnType<typeof booking>[]) =>
    list(bookings).map(({ name, email, phone }) => [name, email, phone]);

describe('listGuests', () => {
    it('lists a guest once, with the details of the last booking', () => {
        const old = booking('Hélène Roy', { contact_email: 'Helene@example.com', contact_phone: '514 555-0100' });
        const recent = booking(' Helene  Roy ', {
            trip_id: 'july',
            contact_email: 'helene@example.com',
            contact_phone: '+15145550199',
        });
        const tickets = [
            { booking_id: old.id, country: 'CA' },
            { booking_id: recent.id, country: 'FR' },
        ];

        expect(list([old, recent], tickets)).toMatchObject([
            { name: 'Helene Roy', email: 'helene@example.com', phone: '+15145550199', country: 'FR' },
        ]);
    });

    it('joins bookings by phone whatever its format, and completes what the last one leaves out', () => {
        const old = booking('Sam', { contact_email: 'sam@example.com', contact_phone: '(514) 555-0100' });
        const recent = booking('Sam', { trip_id: 'july', contact_phone: '+15145550100' });

        expect(contacts([old, recent])).toEqual([['Sam', 'sam@example.com', '+15145550100']]);
    });

    it('joins two bookings that only a third one links', () => {
        const byEmail = booking('Sam', { trip_id: 'september', contact_email: 'sam@example.com' });
        const byPhone = booking('Sam', { trip_id: 'july', contact_phone: '5145550100' });
        const both = booking('Sam', { contact_email: 'sam@example.com', contact_phone: '5145550100' });

        expect(contacts([byEmail, byPhone, both])).toEqual([['Sam', 'sam@example.com', '5145550100']]);
    });

    it('keeps apart the same name with other details, and the same email with another name', () => {
        expect(
            contacts([
                booking('Sam Roy', { trip_id: 'july', contact_email: 'sam@example.com' }),
                booking('Sam Roy', { contact_email: 'other@example.com' }),
                booking('Luc Roy', { trip_id: 'september', contact_email: 'sam@example.com' }),
            ]),
        ).toEqual([
            ['Luc Roy', 'sam@example.com', null],
            ['Sam Roy', 'sam@example.com', null],
            ['Sam Roy', 'other@example.com', null],
        ]);
    });

    it('leaves out another program, a booking not confirmed in time, and one without a name or details', () => {
        const contact_email = 'x@example.com';

        expect(
            contacts([
                booking('Other program', { program_id: 'p2', contact_email }),
                booking('Expired', { contact_email, confirmation_expires_at: '2026-08-20T15:00:00Z' }),
                booking('No details', { contact_email: ' ' }),
                booking(null, { contact_email }),
                booking('Being confirmed', { contact_email, confirmation_expires_at: '2026-08-20T17:00:00Z' }),
            ]),
        ).toEqual([['Being confirmed', contact_email, null]]);
    });
});

describe('guestPresence', () => {
    const presence = (...bookings: Record<string, string | null>[]) =>
        guestPresence(
            list(bookings.map((changes) => booking('Sam', { contact_phone: '5145550100', ...changes })))[0]!,
            TIMEZONE,
            NOW,
        );

    it('gives the last trip that was not cancelled', () => {
        expect(
            presence({ trip_id: 'june' }, { trip_id: 'july', deleted_at: '2026-07-01T00:00:00Z' }, { trip_id: 'september' }),
        ).toEqual({ kind: 'lastVisit', departureAt: '2026-06-10T15:00:00.000Z' });
    });

    it('says first that the guest is booked today, on the next trip if there is one', () => {
        expect(presence({ trip_id: 'june' }, { trip_id: 'this-morning' })).toEqual({
            kind: 'today',
            departureAt: '2026-08-20T14:00:00.000Z',
        });
        expect(presence({ trip_id: 'this-morning' }, { trip_id: 'this-afternoon' })).toEqual({
            kind: 'today',
            departureAt: '2026-08-20T18:00:00.000Z',
        });
    });

    it('gives the coming trip of a guest who never came, and nothing for a cancelled or missing trip', () => {
        expect(presence({ trip_id: 'september' })).toEqual({
            kind: 'upcoming',
            departureAt: '2026-09-10T15:00:00.000Z',
        });
        expect(presence({ deleted_at: '2026-06-01T00:00:00Z' })).toBeNull();
        expect(presence({ trip_id: 'gone' })).toBeNull();
    });
});

describe('findGuests', () => {
    const guests = list([
        booking('Omar Diallo', { trip_id: 'september', contact_phone: '+33612345678' }),
        booking('Marie Côté', { trip_id: 'july', contact_phone: '+15145550100' }),
        booking('Luc Martin', { contact_email: 'luc@example.com' }),
    ]);
    const find = (text: string) => findGuests(guests, text).map(({ name }) => name);

    it('waits for two letters or three digits', () => {
        expect(find('')).toEqual([]);
        expect(find(' m ')).toEqual([]);
        expect(find('51')).toEqual([]);
    });

    it('ignores accents, and puts the start of a name or surname first', () => {
        expect(find('cote')).toEqual(['Marie Côté']);
        expect(find('MÀR')).toEqual(['Marie Côté', 'Luc Martin', 'Omar Diallo']);
    });

    it('finds a name pasted with a no-break space', () => {
        expect(find('marie\u00a0côté')).toEqual(['Marie Côté']);
    });

    it.each(['514', '514 555', '(514) 555-01', '555-0100', '+1 514 555 0100'])('finds the phone « %s »', (text) => {
        expect(find(text)).toEqual(['Marie Côté']);
    });

    it('shows five guests at most, the most recent first', () => {
        const many = list(
            ['june', 'june', 'june', 'june', 'june', 'july'].map((trip_id, index) =>
                booking(`Sam ${index}`, { trip_id, contact_email: `sam${index}@example.com` }),
            ),
        );

        expect(findGuests(many, 'sam')).toHaveLength(5);
        expect(findGuests(many, 'sam')[0]!.name).toBe('Sam 5');
    });
});
