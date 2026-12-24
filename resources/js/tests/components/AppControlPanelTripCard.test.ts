import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import AppControlPanelTripCard from '../../components/control-panel/AppControlPanelTripCard.vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { groupTicketsByBookingId } from '../../utilities/control-panel-manifest';

vi.mock('vue-i18n', () => ({
    useI18n: () => ({ locale: { value: 'en-US' }, t: (key: string) => key }),
}));

vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: vi.fn() }),
}));

const DEPARTURE = '2026-06-15T14:00:00Z';
const minutesBeforeDeparture = (minutes: number): number =>
    new Date(DEPARTURE).getTime() - minutes * 60_000;

const lateTicket = { id: 'ticket-late', name: 'Late', booking_id: 'booking-late', ticket_type_id: null };
const releasedTicket = {
    id: 'ticket-released',
    name: 'Released',
    booking_id: 'booking-released',
    ticket_type_id: null,
};

function mountCard(
    nowMs: number,
    capacity = 2,
    attendanceConfirmed = false,
    awaitingConfirmation = false,
) {
    const bookedTicket = {
        ...lateTicket,
        attendance_confirmed: attendanceConfirmed,
        awaiting_confirmation: awaitingConfirmation,
    };
    const card = {
        trip: { id: 'trip-1', scheduled_departure_at: DEPARTURE, capacity },
        voyage: null,
        passengers: [],
        activePassengers: [],
        bookedCount: 1,
        activeBookedCount: 1,
        bookingTickets: [bookedTicket],
        pendingBookingGroups: groupTicketsByBookingId([bookedTicket]),
        activePendingBookingGroups: groupTicketsByBookingId([bookedTicket]),
        releasedBookingGroups: groupTicketsByBookingId([releasedTicket]),
        initialBoatIds: [],
        initialGuideIds: [],
    } as unknown as ControlPanelTripCardModel;

    return mount(AppControlPanelTripCard, {
        props: { card, programTimezone: 'America/Toronto', nowMs },
        global: {
            plugins: [Quasar],
            stubs: { QScrollArea: { template: '<div><slot /></div>' } },
        },
    });
}

describe('AppControlPanelTripCard seat release', () => {
    it('offers to release seats only from 5 minutes before departure', async () => {
        const wrapper = mountCard(minutesBeforeDeparture(6));
        expect(wrapper.text()).not.toContain('programsControl.releaseSeats');

        await wrapper.setProps({ nowMs: minutesBeforeDeparture(5) });
        const button = wrapper
            .findAll('button')
            .find((candidate) => candidate.text().includes('programsControl.releaseSeats'));
        await button?.trigger('click');

        expect(wrapper.emitted('release-seats')).toHaveLength(1);
    });

    it('readmits a latecomer while a seat is left', async () => {
        const wrapper = mountCard(minutesBeforeDeparture(2));

        await wrapper.get('button[aria-label="programsControl.readmit"]').trigger('click');

        expect(wrapper.emitted('check-in-booking')).toEqual([['booking-released', [releasedTicket]]]);
    });

    it('does not offer to readmit anyone once the boat is full', () => {
        const wrapper = mountCard(minutesBeforeDeparture(2), 1);

        expect(wrapper.text()).toContain('Released');
        expect(wrapper.find('button[aria-label="programsControl.readmit"]').exists()).toBe(false);
    });
});

describe('AppControlPanelTripCard attendance answers', () => {
    it('marks the guests who answered that they are coming', () => {
        const label = '[aria-label="programsControl.attendanceConfirmed"]';

        expect(mountCard(minutesBeforeDeparture(60), 2, true).findAll(label)).toHaveLength(1);
        expect(mountCard(minutesBeforeDeparture(60)).findAll(label)).toHaveLength(0);
    });
});

it('marks a guest who has not confirmed their email address', () => {
    const label = '[aria-label="programsControl.awaitingConfirmation"]';

    expect(mountCard(minutesBeforeDeparture(60)).find(label).exists()).toBe(false);
    expect(mountCard(minutesBeforeDeparture(60), 2, false, true).find(label).exists()).toBe(true);
});
