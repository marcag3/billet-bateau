import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import AppControlPanelTripCard from '../../components/control-panel/AppControlPanelTripCard.vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import {
    groupTicketsByBookingId,
    type ControlPanelBookingTicketRow,
} from '../../utilities/control-panel-manifest';

vi.mock('vue-i18n', () => ({
    useI18n: () => ({
        locale: { value: 'en-US' },
        t: (key: string, named: Record<string, unknown> = {}) => [key, ...Object.values(named)].join(' '),
    }),
}));

vi.mock('../../composables/useConfirmDialog', () => ({
    useConfirmDialog: () => ({ confirm: ({ onOk }: { onOk: () => void }) => onOk() }),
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
        bookedCount: 1,
        activeBookedCount: 1,
        bookingTickets: [bookedTicket],
        pendingBookingGroups: groupTicketsByBookingId([bookedTicket]),
        activePendingBookingGroups: groupTicketsByBookingId([bookedTicket]),
        releasedBookingGroups: groupTicketsByBookingId([releasedTicket]),
        ticketTypeIdsByTicketId: {},
        initialBoatIds: [],
        initialGuideIds: [],
    } as unknown as ControlPanelTripCardModel;

    return mount(AppControlPanelTripCard, {
        props: { card, programTimezone: 'America/Toronto', nowMs },
        global: { plugins: [Quasar] },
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

        await wrapper.get('button[aria-label="programsControl.readmitName Released"]').trigger('click');

        expect(wrapper.emitted('check-in-booking')).toEqual([['booking-released', [releasedTicket]]]);
    });

    it('does not offer to readmit anyone once the boat is full', () => {
        const wrapper = mountCard(minutesBeforeDeparture(2), 1);

        expect(wrapper.text()).toContain('Released');
        expect(wrapper.find('button[aria-label="programsControl.readmitName Released"]').exists()).toBe(false);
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

describe('AppControlPanelTripCard list', () => {
    const tickets = Array.from({ length: 10 }, (_, index) => ({
        id: `t${index}`,
        name: 'asd2',
        booking_id: 'b1',
        ticket_type_id: 'adult',
    }));

    function groupCard(
        status: string | null,
        boarded: number,
        pending: ControlPanelBookingTicketRow[],
        capacity = 12,
    ): ControlPanelTripCardModel {
        return {
            trip: { id: 'trip-1', scheduled_departure_at: DEPARTURE, capacity },
            voyage: status == null ? null : { id: 'v1', status },
            passengers: tickets.slice(0, boarded).map((ticket) => ({
                id: `p-${ticket.id}`,
                name: ticket.name,
                booking_id: ticket.booking_id,
                booking_ticket_id: ticket.id,
            })),
            bookedCount: pending.length,
            bookingTickets: [],
            pendingBookingGroups: groupTicketsByBookingId(pending),
            releasedBookingGroups: [],
            ticketTypeIdsByTicketId: Object.fromEntries(tickets.map((ticket) => [ticket.id, 'adult'])),
            initialBoatIds: [],
            initialGuideIds: [],
        } as unknown as ControlPanelTripCardModel;
    }

    const mountGroup = (card: ControlPanelTripCardModel) =>
        mount(AppControlPanelTripCard, {
            props: {
                card,
                programTimezone: 'America/Toronto',
                nowMs: minutesBeforeDeparture(60),
                ticketTypeTitlesById: { adult: 'Adulte' },
            },
            global: { plugins: [Quasar] },
        });

    const addButtons = (wrapper: ReturnType<typeof mountGroup>) =>
        wrapper.findAll('button[aria-label^="programsControl.addWalkInSeats"]');

    it('has one button to add a guest, only while there is a seat', async () => {
        const wrapper = mountGroup(groupCard(null, 0, []));
        expect(addButtons(wrapper)).toHaveLength(1);
        await addButtons(wrapper)[0].trigger('click');
        expect(wrapper.emitted('open-walk-in')).toHaveLength(1);

        expect(addButtons(mountGroup(groupCard('ready', 10, [], 10)))).toHaveLength(0);
        expect(addButtons(mountGroup(groupCard('underway', 0, [])))).toHaveLength(0);
    });

    it('opens a group to undo the check-in of one person', async () => {
        const wrapper = mountGroup(groupCard('ready', 10, []));
        const toggle = wrapper.get('button[aria-expanded]');
        expect(wrapper.findAll('.q-list .q-item')).toHaveLength(2);
        expect(toggle.attributes('aria-expanded')).toBe('false');
        expect(wrapper.text()).not.toContain('Adulte');

        await toggle.trigger('click');
        expect(toggle.attributes('aria-expanded')).toBe('true');
        expect(wrapper.text()).toContain('Adulte');
        await wrapper
            .get('button[aria-label="programsControl.undoCheckInName asd2 (3/10)"]')
            .trigger('click');

        expect(wrapper.emitted('undo-check-in-passenger')).toEqual([['p-t2']]);
    });

    it('keeps a group open, with the right counts, when another device boards someone', async () => {
        const wrapper = mountGroup(groupCard(null, 0, tickets));
        await wrapper.get('button[aria-expanded]').trigger('click');

        await wrapper.setProps({ card: groupCard('ready', 4, tickets.slice(4)) });

        const toggle = wrapper.get('button[aria-expanded]');
        expect(toggle.attributes('aria-expanded')).toBe('true');
        expect(toggle.attributes('aria-label')).toContain('presentCount 4 · programsControl.pendingCount 6');
        await wrapper.get('button[aria-label="programsControl.checkInName asd2 (6)"]').trigger('click');
        expect(wrapper.emitted('check-in-booking')).toEqual([['b1', tickets.slice(4)]]);
    });
});
