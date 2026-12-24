import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicCustomerBookingsPage from '../../pages/PublicCustomerBookingsPage.vue';
import { quasarOptions } from '../../quasar.options';
import { PublicApiRequestError } from '../../services/publicApi';

const { fetchPublicJsonMock, sendPublicJsonMock, replaceMock } = vi.hoisted(() => ({
    fetchPublicJsonMock: vi.fn(),
    sendPublicJsonMock: vi.fn(),
    replaceMock: vi.fn(),
}));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({ locale: { value: 'en' }, t: (key: string) => key }),
}));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRouter: () => ({ replace: replaceMock }),
}));
vi.mock('../../services/publicApi', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../services/publicApi')>()),
    fetchPublicJson: fetchPublicJsonMock,
    sendPublicJson: sendPublicJsonMock,
}));

const BOOKINGS_URL = '/api/customer/bookings';

function ticketType(id: string, title: string) {
    return {
        id,
        title,
        price_cents: 0,
        is_pay_what_you_can: false,
        min_per_purchase: 0,
        max_per_purchase: null,
        depends_on_ticket_type_id: null,
        max_per_reference_ticket: null,
    };
}

function booking(id: string, overrides: Record<string, unknown> = {}) {
    return {
        status: 'upcoming',
        block_reason: null,
        summary: {
            id,
            program_name: 'Harbor Tours',
            product_name: `Product of ${id}`,
            departure_at: '2026-06-19T18:00:00Z',
            timezone: 'America/Toronto',
            ticket_summary: '2 × Adult, 1 × Child',
        },
        ticket_types: [ticketType('adult', 'Adult'), ticketType('child', 'Child')],
        ticket_quantities: { adult: 2, child: 1 },
        min_tickets: 1,
        ...overrides,
    };
}

async function mountPage(bookings: unknown[]) {
    fetchPublicJsonMock.mockImplementation(async (url: string) => ({
        data: url === BOOKINGS_URL ? bookings : [{ id: 'trip-2', scheduled_departure_at: '2026-06-20T18:00:00Z', product_name: 'Later' }],
    }));
    const wrapper = mount(PublicCustomerBookingsPage, {
        global: {
            plugins: [[Quasar, quasarOptions]],
            stubs: {
                QPage: { template: '<div><slot /></div>' },
                PublicProgramBookingTripStep: {
                    template: '<button data-testid="pick-trip" @click="$emit(\'continue\', \'trip-2\')" />',
                },
            },
        },
    });
    await flushPromises();

    return wrapper;
}

/** Dialogs are rendered at the end of the body. */
async function clickInDialog(selector: string): Promise<void> {
    await new DOMWrapper(document.body).get(selector).trigger('click');
    await flushPromises();
}

describe('PublicCustomerBookingsPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = '';
    });

    it('offers changes only for upcoming bookings that are still open', async () => {
        const wrapper = await mountPage([
            booking('past', { status: 'past', block_reason: 'past_departure' }),
            booking('open'),
            booking('checked-in', { block_reason: 'checked_in' }),
            booking('cancelled', { status: 'cancelled', block_reason: 'cancelled' }),
        ]);

        const cards = wrapper.findAll('[data-testid="upcoming-booking"]');
        expect(cards.map((card) => card.find('[data-testid="cancel"]').exists())).toEqual([true, false]);
        expect(cards[1].text()).toContain('publicCustomerBookings.blockedCheckedIn');

        const history = wrapper.get('[data-testid="history"]').text();
        expect(history).toContain('Product of past');
        expect(history).toContain('Product of cancelled');
        expect(history).not.toContain('Product of open');
    });

    it('sends how many tickets of each type to keep', async () => {
        const wrapper = await mountPage([booking('open')]);
        await wrapper.get('[data-testid="reduce"]').trigger('click');
        await flushPromises();

        const confirmButton = document.querySelector<HTMLButtonElement>('[data-testid="confirm-reduce"]');
        expect(confirmButton?.disabled).toBe(true);

        const removeButtons = [...document.querySelectorAll<HTMLElement>('.q-dialog .q-btn')].filter(
            (button) => button.querySelector('.q-icon')?.textContent === 'remove',
        );
        removeButtons[0].click();
        await flushPromises();
        await clickInDialog('[data-testid="confirm-reduce"]');

        expect(sendPublicJsonMock).toHaveBeenCalledExactlyOnceWith('PATCH', `${BOOKINGS_URL}/open/tickets`, {
            ticket_quantities: { adult: 1, child: 1 },
        });
    });

    it('explains the minimum of the trip instead of removing too many seats', async () => {
        const wrapper = await mountPage([booking('open', { min_tickets: 3 })]);
        await wrapper.get('[data-testid="reduce"]').trigger('click');
        await flushPromises();
        await clickInDialog('[aria-label="publicBooking.removeTicket"]');

        expect(document.querySelector('.q-dialog')?.textContent).toContain('publicCustomerBookings.keepMinimum');
        expect(document.querySelector<HTMLButtonElement>('[data-testid="confirm-reduce"]')?.disabled).toBe(true);
    });

    it('keeps the booking and offers the trips again when the new one is full', async () => {
        sendPublicJsonMock.mockRejectedValue(new PublicApiRequestError('', 422, { errors: { trip_id: ['Full'] } }));
        const wrapper = await mountPage([booking('open')]);
        await wrapper.get('[data-testid="change-trip"]').trigger('click');
        await flushPromises();
        await clickInDialog('[data-testid="pick-trip"]');
        fetchPublicJsonMock.mockClear();
        await clickInDialog('[data-testid="confirm-trip"]');

        expect(document.body.textContent).toContain('publicCustomerBookings.tripRefused');
        expect(fetchPublicJsonMock.mock.calls.map(([url]) => url)).toEqual([BOOKINGS_URL, `${BOOKINGS_URL}/open/trips`]);
    });

    it('asks to sign in again when the session ended', async () => {
        sendPublicJsonMock.mockRejectedValue(new PublicApiRequestError('', 401, {}));
        const wrapper = await mountPage([booking('open')]);
        await wrapper.get('[data-testid="cancel"]').trigger('click');
        await flushPromises();
        // The red button does nothing until the dialog is open.
        await vi.waitFor(async () => {
            await clickInDialog('.q-dialog-plugin .q-btn:last-child');
            expect(sendPublicJsonMock).toHaveBeenCalledWith('DELETE', `${BOOKINGS_URL}/open`);
        });
        await flushPromises();

        expect(replaceMock).toHaveBeenCalledWith({ name: 'public.customer.login' });
    });
});
