import { isBookingCancelled } from './booking-actions';
import { bookingConfirmationState } from './booking-confirmation';
import { cleanText } from './clean-text';
import { programTodayYmd, toIsoOrNull, toTimezoneDateYmd } from './program-timezone-datetime';
import { filterRowsBySearch, foldForSearch } from './text-search';

type GuestBooking = {
    id: string;
    program_id: string | null;
    trip_id: string | null;
    contact_name: string | null;
    contact_email: string | null;
    contact_phone: string | null;
    deleted_at: string | null;
    confirmation_expires_at: string | null;
};

/** Someone with a booking in the program, and the details of their last one. */
export type Guest = {
    /** The id of that booking. */
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    country: string | null;
    /** The trips of the bookings that were not cancelled, as ISO dates, the last one first. */
    departures: string[];
};

export type GuestPresence = { kind: 'today' | 'lastVisit' | 'upcoming'; departureAt: string };

const MIN_LETTERS = 2;
/** Nobody looks for a date here, so fewer digits than in the tables are enough. */
const MIN_DIGITS = 3;
const MAX_FOUND = 5;

function textOrNull(value: string | null): string | null {
    return cleanText(String(value ?? '')).replace(/\s+/g, ' ') || null;
}

function isSamePerson(a: Guest, b: Guest): boolean {
    const email = (guest: Guest) => guest.email?.toLowerCase();
    const phone = (guest: Guest) => guest.phone?.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

    return (a.email !== null && email(a) === email(b)) || (a.phone !== null && phone(a) === phone(b));
}

/**
 * Each guest once, the most recent first. The same name with the same email or phone is one person. A booking
 * without either has nothing to fill, and one that was not confirmed in time is not from a known guest.
 */
export function listGuests(input: {
    programId: string;
    bookings: readonly GuestBooking[];
    tickets: readonly { booking_id: string | null; country: string | null }[];
    trips: readonly { id: string; scheduled_departure_at: Date | string | null }[];
    nowMs: number;
}): Guest[] {
    const departures = new Map(input.trips.map((trip) => [trip.id, toIsoOrNull(trip.scheduled_departure_at)]));
    const countries = new Map(
        input.tickets.flatMap(({ booking_id, country }) => (textOrNull(country) ? [[booking_id, country]] : [])),
    );

    const bookings = input.bookings
        .filter(
            (booking) =>
                booking.program_id === input.programId &&
                bookingConfirmationState(booking.confirmation_expires_at, input.nowMs) !== 'expired',
        )
        .map((booking) => ({ booking, departureAt: departures.get(String(booking.trip_id)) ?? '' }))
        .sort((a, b) => Number(a.departureAt < b.departureAt) - Number(a.departureAt > b.departureAt));

    const guests = new Set<Guest>();
    const guestsByName = new Map<string, Guest[]>();

    for (const { booking, departureAt } of bookings) {
        const name = textOrNull(booking.contact_name);
        const guest: Guest = {
            id: booking.id,
            name: name ?? '',
            email: textOrNull(booking.contact_email),
            phone: textOrNull(booking.contact_phone),
            country: countries.get(booking.id) ?? null,
            departures: !isBookingCancelled(booking.deleted_at) && departureAt !== '' ? [departureAt] : [],
        };
        if (name === null || (guest.email === null && guest.phone === null)) {
            continue;
        }

        const key = foldForSearch(name);
        const namesakes = guestsByName.get(key) ?? [];
        const [known, ...linked] = [...namesakes.filter((other) => isSamePerson(other, guest)), guest];
        for (const older of linked) {
            known!.email ??= older.email;
            known!.phone ??= older.phone;
            known!.country ??= older.country;
            known!.departures = [...known!.departures, ...older.departures].sort().reverse();
            guests.delete(older);
        }
        guests.add(known!);
        guestsByName.set(key, [...namesakes.filter((other) => !linked.includes(other) && other !== known), known!]);
    }

    return [...guests];
}

/** What staff should know first: a booking of today, else the last visit, else the next trip. */
export function guestPresence({ departures }: Guest, timezone: string, nowMs: number): GuestPresence | null {
    const now = new Date(nowMs).toISOString();
    const todayYmd = programTodayYmd(timezone, nowMs);
    const today = departures.filter((iso) => toTimezoneDateYmd(iso, timezone) === todayYmd);
    const nextOf = (isos: string[]) => isos.filter((iso) => iso >= now).at(-1);

    const found: [GuestPresence['kind'], string | undefined][] = [
        ['today', nextOf(today) ?? today[0]],
        ['lastVisit', departures.find((iso) => iso < now)],
        ['upcoming', nextOf(departures)],
    ];
    const [kind, departureAt] = found.find(([, iso]) => iso !== undefined) ?? [];

    return kind === undefined || departureAt === undefined ? null : { kind, departureAt };
}

/** The guests whose name or phone has this text: first those with a name or surname that starts with it. */
export function findGuests(guests: Guest[], searchText: string): Guest[] {
    const needle = foldForSearch(searchText);
    if (needle.length < MIN_LETTERS) {
        return [];
    }

    const found = filterRowsBySearch(guests, needle, [({ name }) => name], ({ phone }) => phone, MIN_DIGITS);
    const startsWord = ({ name }: Guest) => ` ${foldForSearch(name)}`.includes(` ${needle}`);

    return [...found.filter(startsWord), ...found.filter((guest) => !startsWord(guest))].slice(0, MAX_FOUND);
}
