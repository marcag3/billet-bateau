import { ref, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { formatIsoInTimezone, formatSpokenTime, toIntlLocale } from '../utilities/program-timezone-datetime';
import { findGuests, guestPresence, listGuests, type Guest } from '../utilities/returning-guests';

export type GuestSuggestion = Guest & {
    /** « Dernière visite : 12 août 2026 », or empty. */
    presence: string;
};

/** Finds the guests of the program from the bookings on the device. */
export function useGuestSuggestions(programId: Readonly<Ref<string>>, timezone: Readonly<Ref<string>>) {
    const { collections } = getAppPowerSyncContext();
    const { t, locale } = useI18n();
    const guests = ref<Guest[]>([]);

    /** Call it when the form opens: the list is built once, not at each letter. */
    async function loadGuests(): Promise<void> {
        const id = programId.value;
        guests.value = [];
        const { bookings, booking_tickets, trips } = collections;
        // The form works without suggestions.
        if (bookings.value === null || booking_tickets.value === null || trips.value === null) {
            return;
        }
        const [bookingRows, ticketRows, tripRows] = await Promise.all([
            bookings.value.toArrayWhenReady(),
            booking_tickets.value.toArrayWhenReady(),
            trips.value.toArrayWhenReady(),
        ]);
        if (id === programId.value) {
            guests.value = listGuests({ programId: id, bookings: bookingRows, tickets: ticketRows, trips: tripRows, nowMs: Date.now() });
        }
    }

    function presenceLabel(guest: Guest): string {
        const presence = guestPresence(guest, timezone.value, Date.now());
        if (presence === null) {
            return '';
        }
        const language = String(locale.value);
        if (presence.kind === 'today') {
            const time = formatSpokenTime(presence.departureAt, timezone.value, language);
            return t('programsControl.guestBookedToday', { time });
        }
        const date = formatIsoInTimezone(presence.departureAt, timezone.value, toIntlLocale(language), {
            dateStyle: 'medium',
        });
        return t(presence.kind === 'lastVisit' ? 'programsControl.guestLastVisit' : 'programsControl.guestBookedOn', {
            date,
        });
    }

    function suggestGuests(searchText: string): GuestSuggestion[] {
        return findGuests(guests.value, searchText).map((guest) => ({ ...guest, presence: presenceLabel(guest) }));
    }

    return { loadGuests, suggestGuests };
}
