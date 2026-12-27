/** A row of `passengers`: one boarding. */
export type Boarding = { id: string; booking_ticket_id?: string | null };

function personKey({ id, booking_ticket_id }: Boarding): string {
    return String(booking_ticket_id ?? '').trim() || id;
}

/** Without a ticket, each boarding is a person of its own. */
export function isSamePerson(a: Boarding, b: Boarding): boolean {
    return personKey(a) === personKey(b);
}

/**
 * The people behind the rows of `passengers`. Two devices offline may each board the same guest: both rows stay, so
 * that a device only takes back what it saw, and they are one person. Count and list people, never the rows.
 *
 * Each person is shown by the row with the smallest id, so that every device shows the same name.
 */
export function boardedPeople<T extends Boarding>(passengers: readonly T[]): T[] {
    const people = new Map<string, T>();
    for (const row of passengers) {
        const key = personKey(row);
        const shown = people.get(key);
        if (shown === undefined || row.id < shown.id) {
            people.set(key, row);
        }
    }

    return [...people.values()];
}
