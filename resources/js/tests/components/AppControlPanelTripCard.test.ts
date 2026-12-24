import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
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

vi.mock('../../composables/useCancellationDialogs', () => ({
    useCancellationDialogs: () => ({ confirmCancelBooking: ({ onOk }: { onOk: () => void }) => onOk() }),
}));

enableAutoUnmount(afterEach);

/** Opens a « more actions » menu, which is rendered at the end of the page, and returns its actions. */
async function openMenu(wrapper: VueWrapper, name: string): Promise<HTMLElement[]> {
    await wrapper.get(`button[aria-label="${forDeparture(name)}"]`).trigger('click');
    await flushPromises();
    return [...document.querySelectorAll<HTMLElement>('.q-menu .q-item')];
}

/** What a screen reader says of the state of the guests. The text of a hidden icon does not count. */
const spokenMarks = (wrapper: VueWrapper): string =>
    wrapper
        .findAll('.q-list .sr-only')
        .map((text) => text.text())
        .join(' ');

const DEPARTURE = '2026-06-15T14:00:00Z';
const TRIP_NAMES = { name: '10:00 AM, Rabaska', departure: '10:00 AM' };
/** The accessible name of an action, with the departure it is for. */
const forDeparture = (action: string): string =>
    `programsControl.actionForDeparture ${action} ${TRIP_NAMES.departure}`;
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
        pendingBookingGroups: groupTicketsByBookingId([bookedTicket]),
        activePendingBookingGroups: groupTicketsByBookingId([bookedTicket]),
        releasedBookingGroups: groupTicketsByBookingId([releasedTicket]),
        ticketTypeIdsByTicketId: {},
        initialBoatIds: [],
        initialGuideIds: [],
    } as unknown as ControlPanelTripCardModel;

    return mount(AppControlPanelTripCard, {
        props: { card, names: TRIP_NAMES, programTimezone: 'America/Toronto', nowMs },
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

        await wrapper.get(`button[aria-label="${forDeparture('programsControl.readmitName Released')}"]`).trigger('click');

        expect(wrapper.emitted('check-in-booking')).toEqual([['booking-released', [releasedTicket]]]);
    });

    it('does not offer to readmit anyone once the boat is full', () => {
        const wrapper = mountCard(minutesBeforeDeparture(2), 1);

        expect(wrapper.text()).toContain('Released');
        expect(wrapper.find('button[aria-label*="programsControl.readmitName"]').exists()).toBe(false);
    });
});

describe('AppControlPanelTripCard attendance answers', () => {
    it('marks the guests who answered that they are coming', () => {
        const label = 'programsControl.attendanceConfirmed';

        expect(spokenMarks(mountCard(minutesBeforeDeparture(60), 2, true))).toContain(label);
        expect(spokenMarks(mountCard(minutesBeforeDeparture(60)))).not.toContain(label);
    });
});

it('marks a guest who has not confirmed their email address', () => {
    const label = 'programsControl.awaitingConfirmation';

    expect(spokenMarks(mountCard(minutesBeforeDeparture(60)))).not.toContain(label);
    expect(spokenMarks(mountCard(minutesBeforeDeparture(60), 2, false, true))).toContain(label);
});

describe('AppControlPanelTripCard list', () => {
    const GROUP_TOGGLE = 'button[aria-label*="programsControl.groupDetails"]';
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
                names: TRIP_NAMES,
                programTimezone: 'America/Toronto',
                nowMs: minutesBeforeDeparture(60),
                ticketTypeTitlesById: { adult: 'Adulte' },
            },
            global: { plugins: [Quasar] },
        });

    const addButtons = (wrapper: ReturnType<typeof mountGroup>) =>
        wrapper.findAll('button[aria-label*="programsControl.addWalkInSeats"]');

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
        const toggle = wrapper.get(GROUP_TOGGLE);
        expect(wrapper.findAll('.q-list .q-item')).toHaveLength(2);
        expect(toggle.attributes('aria-expanded')).toBe('false');
        expect(wrapper.text()).not.toContain('Adulte');

        await toggle.trigger('click');
        expect(toggle.attributes('aria-expanded')).toBe('true');
        expect(wrapper.text()).toContain('Adulte');
        const [undo] = await openMenu(wrapper, 'programsControl.moreActionsName asd2 (3/10)');
        expect(undo.textContent).toContain('programsControl.undoCheckInName asd2 (3/10)');
        undo.click();

        expect(wrapper.emitted('undo-check-in-passenger')).toEqual([['p-t2']]);
    });

    it('keeps a group open, with the right counts, when another device boards someone', async () => {
        const wrapper = mountGroup(groupCard(null, 0, tickets));
        await wrapper.get(GROUP_TOGGLE).trigger('click');

        await wrapper.setProps({ card: groupCard('ready', 4, tickets.slice(4)) });

        const toggle = wrapper.get(GROUP_TOGGLE);
        expect(toggle.attributes('aria-expanded')).toBe('true');
        expect(toggle.attributes('aria-label')).toContain('presentCount 4 · programsControl.pendingCount 6');
        await wrapper.get(`button[aria-label="${forDeparture('programsControl.checkInName asd2 (6)')}"]`).trigger('click');
        expect(wrapper.emitted('check-in-booking')).toEqual([['b1', tickets.slice(4)]]);
    });

    it('keeps what removes a booking or cancels the trip in a menu, away from the check-in', async () => {
        const wrapper = mountGroup(groupCard(null, 0, [lateTicket]));
        expect(wrapper.find(`button[aria-label="${forDeparture('programsControl.checkInName Late')}"]`).exists()).toBe(true);
        expect(wrapper.html()).not.toMatch(/removeWalkInName|cancelTrip/);

        const [remove] = await openMenu(wrapper, 'programsControl.moreActionsName Late');
        expect(remove.textContent).toContain('programsControl.removeWalkInName Late');
        remove.click();
        expect(wrapper.emitted('remove-booking')).toEqual([['booking-late']]);
    });

    it('cancels a trip from its menu, until the departure', async () => {
        const wrapper = mountGroup(groupCard('ready', 0, []));
        const [cancel] = await openMenu(wrapper, 'programsControl.moreActionsTrip');
        cancel.click();
        expect(wrapper.emitted('cancel')).toHaveLength(1);

        const menus = 'button[aria-label*="programsControl.moreActions"]';
        expect(mountGroup(groupCard('underway', 0, [lateTicket])).findAll(menus)).toHaveLength(0);
        expect(mountGroup(groupCard('completed', 1, [])).findAll(menus)).toHaveLength(0);
    });

    it('says how many people were on board a cancelled trip, and who', () => {
        const wrapper = mountGroup(groupCard('cancelled', 1, [lateTicket]));

        expect(wrapper.text()).toContain('programsControl.wasOnBoardCount 1');
        expect(wrapper.text()).not.toContain('programsControl.presentCount');
        expect(spokenMarks(wrapper).match(/programsControl\.wasOnBoard/g)).toHaveLength(1);
        expect(spokenMarks(wrapper)).not.toContain('programsControl.present');
    });

    it('has a title with the time, the product and the status, and a section that can be reached by id', () => {
        const wrapper = mountGroup(groupCard('ready', 1, []));
        const title = wrapper.get('h2');

        expect(title.get('.sr-only').text()).toBe('10:00 AM, Rabaska, programsControl.tripStatusBoarding');
        expect(wrapper.element.tagName).toBe('SECTION');
        expect(wrapper.attributes('id')).toBe('trip-trip-1');
        expect(wrapper.attributes('aria-labelledby')).toBe(title.attributes('id'));
    });

    it('opens a booking from a button that says who, in which state and for which departure', async () => {
        const wrapper = mountGroup(groupCard('ready', 1, []));
        const nameButton = wrapper.get('.q-list button[type="button"]:not(.q-btn)');

        expect(spokenMarks(wrapper)).toContain('programsControl.present');
        expect(nameButton.text()).toContain('asd2');
        expect(nameButton.text()).toContain(forDeparture('programsControl.openBooking'));
        await nameButton.trigger('click');
        expect(wrapper.emitted('open-booking')).toEqual([['b1']]);
    });

    it('gives a different name to each button, even for guests who share a name', async () => {
        const namesake = { ...lateTicket, id: 'ticket-later', booking_id: 'booking-later' };
        const wrapper = mountGroup(groupCard('ready', 4, [...tickets.slice(4), lateTicket, namesake]));
        await wrapper.get(GROUP_TOGGLE).trigger('click');

        const names = wrapper
            .findAll('button')
            .map((button) => button.attributes('aria-label') ?? button.text());

        expect(names.filter((name) => name.includes('checkInName Late'))).toHaveLength(2);
        expect(new Set(names).size).toBe(names.length);
    });
});
