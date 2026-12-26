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

vi.mock('../../composables/useCancellationDialogs', () => ({
    useCancellationDialogs: () => ({
        confirmCancelBooking: ({ onOk }: { onOk: (announced: object) => void }) => onOk({ isEmailAnnounced: true }),
        confirmRemovePassenger: ({ onOk }: { onOk: () => void }) => onOk(),
    }),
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

        expect(wrapper.emitted('remove-passenger')).toEqual([['p-t2']]);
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
        expect(wrapper.emitted('remove-booking')).toEqual([['booking-late', { isEmailAnnounced: true }]]);
    });

    it('offers to remove a booking whose seats were given away, like the bookings page', async () => {
        const wrapper = mountCard(minutesBeforeDeparture(1));

        const [remove] = await openMenu(wrapper, 'programsControl.moreActionsName Released');
        expect(remove.textContent).toContain('programsControl.removeWalkInName Released');
    });

    it.each([
        ['on the water, with an absent guest', 'underway', [lateTicket], true],
        ['back, with an absent guest', 'completed', [lateTicket], true],
        ['on the water, with everyone on board', 'underway', [], false],
        ['still to leave', 'ready', [lateTicket], false],
        ['cancelled', 'cancelled', [lateTicket], false],
    ])('says once why an absent guest cannot be cancelled: %s', (_state, status, absent, isSaid) => {
        const wrapper = mountGroup(groupCard(status, 2, absent));

        expect(wrapper.text().split('programsControl.cancelBookingAfterDeparture')).toHaveLength(isSaid ? 2 : 1);
    });

    it('cancels a trip from its menu, until the departure', async () => {
        const wrapper = mountGroup(groupCard('ready', 0, []));
        const [cancel] = await openMenu(wrapper, 'programsControl.moreActionsTrip');
        cancel.click();
        expect(wrapper.emitted('cancel')).toHaveLength(1);

        const menus = 'button[aria-label*="programsControl.moreActions"]';
        expect(mountGroup(groupCard('completed', 1, [])).findAll(menus)).toHaveLength(0);
    });

    it('offers only to undo the departure in the menu of a trip on the water', async () => {
        const wrapper = mountGroup(groupCard('underway', 1, []));

        const actions = await openMenu(wrapper, 'programsControl.moreActionsTrip');
        expect(actions.map((action) => action.getAttribute('aria-label'))).toEqual([
            forDeparture('programsControlAdmin.revertDepart'),
        ]);
        actions[0].click();

        expect(wrapper.emitted('revert-depart')).toHaveLength(1);
        expect(wrapper.emitted('cancel')).toBeUndefined();
    });

    it('offers to restore a cancelled trip until the end of its day', async () => {
        const wrapper = mountGroup(groupCard('cancelled', 0, []));
        const restore = `button[aria-label="${forDeparture('programsControl.uncancelTrip')}"]`;

        await wrapper.setProps({ nowMs: Date.parse('2026-06-15T14:15:00Z') });
        expect(wrapper.find(restore).exists()).toBe(true);

        await wrapper.setProps({ nowMs: Date.parse('2026-06-16T04:00:00Z') });
        expect(wrapper.find(restore).exists()).toBe(false);
    });

    it.each([
        { status: null, buttons: ['addWalkInSeats', 'moreActionsTrip'] },
        { status: 'draft', buttons: ['addWalkInSeats', 'moreActionsTrip'] },
        { status: 'ready', buttons: ['departName', 'addWalkInSeats', 'moreActionsTrip'] },
        { status: 'underway', buttons: ['arrive', 'moreActionsTrip'] },
        { status: 'completed', buttons: [] },
        { status: 'cancelled', buttons: ['uncancelTrip'] },
    ])('has the buttons of its status: $status', ({ status, buttons }) => {
        const labels = mountGroup(groupCard(status, 0, []))
            .findAll('button')
            .map((item) => item.attributes('aria-label')?.match(/programsControl\.(?!actionForDeparture)(\w+)/)?.[1]);

        expect(labels).toEqual(buttons);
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

describe('AppControlPanelTripCard times', () => {
    const mountWith = (overrides: Record<string, unknown>) => {
        const { card } = mountCard(minutesBeforeDeparture(60)).props();
        return mount(AppControlPanelTripCard, {
            props: {
                card: { ...card, ...overrides } as ControlPanelTripCardModel,
                names: TRIP_NAMES,
                programTimezone: 'America/Toronto',
                nowMs: minutesBeforeDeparture(60),
            },
            global: { plugins: [Quasar] },
        });
    };
    const leavingAt = (scheduled_departure_at: string | null) =>
        mountWith({ voyage: { id: 'v1', status: 'ready', scheduled_departure_at } });
    const shown = (wrapper: VueWrapper) =>
        wrapper.findAll('[aria-hidden="true"]').map((text) => text.text()).join('|');

    it('labels the time of the trip and the planned departure when they differ', () => {
        const wrapper = leavingAt('2026-06-15T14:15:00Z');

        expect(shown(wrapper)).toContain(
            'programsControlAdmin.trip|10:00 AM|programsControlAdmin.scheduledDeparture|10:15 AM',
        );
        expect(wrapper.get('h2 .sr-only').text()).toBe(
            'programsControl.tripTime 10:00 AM, Rabaska, programsControl.plannedDeparture 10:15 AM, programsControl.tripStatusBoarding',
        );
    });

    it.each([null, DEPARTURE])('shows only the time of the trip when the planned departure is %s', (plannedAt) => {
        const wrapper = leavingAt(plannedAt);

        expect(wrapper.get('h2 [aria-hidden="true"]').text()).toBe('10:00 AM');
        expect(wrapper.text()).not.toContain('programsControl.plannedDeparture');
        expect(shown(wrapper)).not.toContain('programsControlAdmin');
        expect(wrapper.text()).not.toContain('programsControl.tripTime');
    });

    it('says with the state, once, that the trip is late', async () => {
        const wrapper = leavingAt(null);
        expect(wrapper.text()).not.toContain('programsControl.tripLate');

        await wrapper.setProps({ nowMs: minutesBeforeDeparture(-1) });
        const title = wrapper.get('h2 .sr-only').text();
        expect(title).toBe('10:00 AM, Rabaska, programsControl.tripStatusBoarding, programsControl.tripLate');
        expect(shown(wrapper)).toContain('programsControl.tripLate');

        await wrapper.setProps({ nowMs: minutesBeforeDeparture(-60) });
        expect(wrapper.get('h2 .sr-only').text()).toBe(title);
        expect(wrapper.find('[aria-live], [role="status"], [role="alert"]').exists()).toBe(false);
    });

    it('opens the release of seats on the time of the trip, whatever the planned departure', () => {
        expect(leavingAt('2026-06-15T13:00:00Z').text()).not.toContain('programsControl.releaseSeats');
    });

    it('shows the time on the water, when it is known', () => {
        expect(mountWith({ timeOnWaterMinutes: 45 }).text()).toContain(
            'programsControl.timeOnWater publicBooking.waterRouteDurationMinutes 45',
        );
        expect(mountWith({ timeOnWaterMinutes: null }).text()).not.toContain('programsControl.timeOnWater');
    });
});
