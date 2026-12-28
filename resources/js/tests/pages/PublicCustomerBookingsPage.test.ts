import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicCustomerBookingsPage from '../../pages/PublicCustomerBookingsPage.vue';
import { quasarOptions } from '../../quasar.options';
import { JsonRequestError } from '../../services/http.client';

const { fetchPublicJsonMock, sendPublicJsonMock, replaceMock } = vi.hoisted(() => ({
    fetchPublicJsonMock: vi.fn(),
    sendPublicJsonMock: vi.fn(),
    replaceMock: vi.fn(),
}));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({
        locale: { value: 'en' },
        t: (key: string, params: { total?: string; time?: string } = {}) =>
            [key, params.total ?? params.time].filter(Boolean).join(' '),
    }),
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

enableAutoUnmount(afterEach);

const BOOKINGS_URL = '/api/customer/bookings';

function ticketType(id: string, title: string) {
    return {
        id,
        title,
        price_cents: 9900,
        is_pay_what_you_can: false,
        min_per_purchase: 0,
        max_per_purchase: null,
        depends_on_ticket_type_id: null,
        max_per_reference_ticket: null,
    };
}

const total = (price_cents: number) => ({ price_cents, has_pay_what_you_can: false, has_unlisted_price: false });

function booking(id: string, overrides: Record<string, unknown> = {}) {
    return {
        status: 'upcoming',
        block_reason: null,
        confirmation_expires_at: null,
        summary: {
            id,
            program_name: 'Harbor Tours',
            product_name: `Product of ${id}`,
            departure_at: '2026-06-19T18:00:00Z',
            timezone: 'America/Toronto',
            ticket_summary: '2 × Adult, 1 × Child',
            address: '1 Harbor Street',
            map_url: 'https://maps.example.com',
        },
        ticket_types: [ticketType('adult', 'Adult'), ticketType('child', 'Child')],
        ticket_quantities: { adult: 2, child: 1 },
        ticket_prices: { adult: total(2500) },
        total: total(6000),
        min_tickets: 1,
        ...overrides,
    };
}

async function mountPage(bookings: unknown[]) {
    fetchPublicJsonMock.mockImplementation(async (url: string) => ({
        data: url === BOOKINGS_URL ? bookings : [{ id: 'trip-2', scheduled_departure_at: '2026-06-20T18:00:00Z', product_name: 'Later' }],
    }));

    return openPage();
}

async function openPage() {
    const wrapper = mount(PublicCustomerBookingsPage, {
        attachTo: document.body,
        global: {
            plugins: [[Quasar, quasarOptions]],
            stubs: {
                QPage: { template: '<main class="q-page"><slot /></main>' },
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

async function comeBack(eventName = 'visibilitychange'): Promise<void> {
    (eventName === 'online' ? window : document).dispatchEvent(new Event(eventName));
    await vi.advanceTimersByTimeAsync(100);
    await flushPromises();
}

describe('PublicCustomerBookingsPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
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

    it('shows the total that each booking was made at, and none when it is not known', async () => {
        const wrapper = await mountPage([
            booking('open'),
            booking('old', { total: null }),
            booking('past', { status: 'past', block_reason: 'past_departure' }),
            booking('cancelled', { status: 'cancelled', block_reason: 'cancelled', total: null }),
        ]);

        const [open, old] = wrapper.findAll('[data-testid="upcoming-booking"]').map((card) => card.text());
        expect(open).toContain('publicBookingSummary.totalLabel$60.00');
        expect(open).toContain('publicBookingSummary.payOnSite');
        expect(old).not.toContain('$');
        expect(old).not.toContain('totalLabel');
        const [cancelled, past] = wrapper.get('[data-testid="history"]').findAll('.q-item').map((item) => item.text());
        expect(past).toContain('publicCustomerBookings.total $60.00');
        expect(cancelled).not.toContain('$');
    });

    it('gives the price of the booking, not the one of today, where seats are removed', async () => {
        const wrapper = await mountPage([booking('open')]);
        await wrapper.get('[data-testid="reduce"]').trigger('click');
        await flushPromises();

        const dialog = document.querySelector('.q-dialog')?.textContent;
        expect(dialog).toContain('$25.00');
        expect(dialog).not.toContain('$99.00');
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

    it.each([
        ['1,5', 'common.wholeNumberFromZero'],
        ['12', 'publicBooking.maxPerType'],
    ])('removes no seat for « %s », and goes to the field that says why', async (typed, reason) => {
        const wrapper = await mountPage([booking('open')]);
        await wrapper.get('[data-testid="reduce"]').trigger('click');
        await flushPromises();
        const field = new DOMWrapper(document.body).get<HTMLInputElement>('[aria-label="publicBooking.ticketQuantity"]');

        await field.setValue(typed);
        await clickInDialog('[data-testid="confirm-reduce"]');

        expect(field.element.value).toBe(typed);
        expect(document.querySelector('.q-dialog')?.textContent).toContain(reason);
        await vi.waitFor(() => expect(document.activeElement).toBe(field.element));
        expect(sendPublicJsonMock).not.toHaveBeenCalled();

        await field.setValue('1');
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
        sendPublicJsonMock.mockRejectedValue(new JsonRequestError('', 422, { trip_id: ['Full'] }));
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
        sendPublicJsonMock.mockRejectedValue(new JsonRequestError('', 401));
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

    describe('when a dialog closes', () => {
        const button = (wrapper: Awaited<ReturnType<typeof mountPage>>, testId: string, index = 0) =>
            wrapper.findAll<HTMLElement>(`[data-testid="${testId}"]`)[index].element;
        const dialogs = () => document.querySelectorAll('.q-dialog').length;

        async function openFrom(opener: HTMLElement): Promise<void> {
            opener.focus();
            opener.click();
            await vi.waitFor(() => expect(document.activeElement?.closest('.q-dialog')).toBeTruthy());
        }

        it.each(['reduce', 'change-trip'])('gives the focus back to the button that opened it (%s)', async (testId) => {
            const wrapper = await mountPage([booking('a'), booking('b')]);
            const opener = button(wrapper, testId, 1);
            await openFrom(opener);

            await clickInDialog('.q-dialog .q-card__actions .q-btn, [aria-label="publicCustomerBookings.close"]');

            await vi.waitFor(() => expect(dialogs()).toBe(0));
            expect(document.activeElement).toBe(opener);
        });

        it('starts again from the booking when it opens again', async () => {
            sendPublicJsonMock.mockResolvedValue(undefined);
            const wrapper = await mountPage([booking('a')]);
            const quantity = () => document.querySelector<HTMLInputElement>('.q-dialog input')?.value;
            await openFrom(button(wrapper, 'reduce'));
            await clickInDialog('[aria-label="publicBooking.removeTicket"]');
            expect(quantity()).toBe('1');
            await clickInDialog('[data-testid="confirm-reduce"]');

            button(wrapper, 'reduce').click();
            await flushPromises();

            expect(quantity()).toBe('2');
        });

        it('moves the focus to the title when the booking is gone', async () => {
            sendPublicJsonMock.mockRejectedValue(new JsonRequestError('', 404));
            const wrapper = await mountPage([booking('a'), booking('b')]);
            await openFrom(button(wrapper, 'reduce'));
            await clickInDialog('[aria-label="publicBooking.removeTicket"]');

            fetchPublicJsonMock.mockResolvedValue({ data: [booking('b')] });
            await clickInDialog('[data-testid="confirm-reduce"]');

            await vi.waitFor(() => expect(dialogs()).toBe(0));
            expect(document.activeElement).toBe(wrapper.get('h1').element);
        });

        it('stays on the card when one seat is left, which cannot be removed', async () => {
            sendPublicJsonMock.mockResolvedValue(undefined);
            const wrapper = await mountPage([booking('a'), booking('b')]);
            await openFrom(button(wrapper, 'reduce', 1));
            await clickInDialog('[aria-label="publicBooking.removeTicket"]');

            fetchPublicJsonMock.mockResolvedValue({
                data: [booking('a'), booking('b', { ticket_quantities: { adult: 1 } })],
            });
            await clickInDialog('[data-testid="confirm-reduce"]');

            await vi.waitFor(() => expect(dialogs()).toBe(0));
            expect(document.activeElement).toBe(button(wrapper, 'change-trip', 1));
        });

        it('leaves the focus alone when no button had it, as after a tap in Safari', async () => {
            const wrapper = await mountPage([booking('a')]);
            button(wrapper, 'reduce').click();
            await flushPromises();
            fetchPublicJsonMock.mockResolvedValue({ data: [] });
            await clickInDialog('.q-dialog .q-card__actions .q-btn');

            await vi.waitFor(() => expect(dialogs()).toBe(0));
            expect(document.activeElement).toBe(document.body);
        });
    });

    it('keeps the focus in the dialog when a trip is chosen, then refused', async () => {
        sendPublicJsonMock.mockRejectedValue(new JsonRequestError('', 422, { trip_id: ['Full'] }));
        const wrapper = await mountPage([booking('open')]);
        await wrapper.get('[data-testid="change-trip"]').trigger('click');
        await flushPromises();

        for (const testId of ['pick-trip', 'confirm-trip']) {
            document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus();
            await clickInDialog(`[data-testid="${testId}"]`);
            expect(document.activeElement?.id).toBe('change-trip-title');
        }
    });

    it('closes the dialog when the session ended, since nothing can be saved any more', async () => {
        sendPublicJsonMock.mockRejectedValue(new JsonRequestError('', 401));
        const wrapper = await mountPage([booking('open')]);
        await wrapper.get('[data-testid="reduce"]').trigger('click');
        await flushPromises();
        await clickInDialog('[aria-label="publicBooking.removeTicket"]');
        await clickInDialog('[data-testid="confirm-reduce"]');

        await vi.waitFor(() => expect(document.querySelector('.q-dialog')).toBeNull());
        expect(replaceMock).toHaveBeenCalledWith({ name: 'public.customer.login' });
    });

    describe('when the customer comes back to the page', () => {
        const cards = (wrapper: Awaited<ReturnType<typeof mountPage>>) =>
            wrapper.findAll('[data-testid="upcoming-booking"]').map((card) => /Product of (\S+?)public/.exec(card.text())?.[1]);
        const answerWith = (bookings: unknown[]) => fetchPublicJsonMock.mockResolvedValue({ data: bookings });

        beforeEach(() => {
            vi.useFakeTimers({
                now: new Date('2026-06-01T12:00:00Z'),
                toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
            });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('shows a booking made in another tab, without hiding the others meanwhile', async () => {
            const wrapper = await mountPage([booking('open')]);
            const card = wrapper.get('[data-testid="upcoming-booking"]').element;
            let answer = (_: unknown) => {};
            fetchPublicJsonMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));

            await comeBack();
            expect(cards(wrapper)).toEqual(['open']);
            answer({ data: [booking('new'), booking('open')] });
            await flushPromises();

            expect(cards(wrapper)).toEqual(['new', 'open']);
            expect(card.isConnected).toBe(true);
        });

        it('reads them once when the network returns at the same time', async () => {
            await mountPage([booking('open')]);
            fetchPublicJsonMock.mockClear();

            window.dispatchEvent(new Event('online'));
            await comeBack();
            await vi.advanceTimersByTimeAsync(10_000);

            expect(fetchPublicJsonMock).toHaveBeenCalledTimes(1);
        });

        it('stays far below the limit of the server when they switch tabs often, and still ends up to date', async () => {
            const wrapper = await mountPage([booking('open')]);
            fetchPublicJsonMock.mockClear();

            for (let count = 0; count < 300; count += 1) {
                document.dispatchEvent(new Event('visibilitychange'));
                await vi.advanceTimersByTimeAsync(200);
            }
            expect(fetchPublicJsonMock.mock.calls.length).toBeLessThanOrEqual(30);

            answerWith([booking('open'), booking('new')]);
            document.dispatchEvent(new Event('visibilitychange'));
            await vi.advanceTimersByTimeAsync(2000);
            await flushPromises();

            expect(cards(wrapper)).toEqual(['open', 'new']);
        });

        it.each([
            ['without network', new Error('offline')],
            ['after too many requests', new JsonRequestError('Too many requests.', 429)],
        ])('keeps what the page shows %s', async (_, error) => {
            const wrapper = await mountPage([booking('open')]);
            fetchPublicJsonMock.mockClear().mockRejectedValue(error);
            const noticesBefore = document.querySelectorAll('.q-notification').length;

            await comeBack();
            expect(fetchPublicJsonMock).toHaveBeenCalledTimes(1);

            expect(cards(wrapper)).toEqual(['open']);
            expect(wrapper.text()).not.toContain('publicCustomerBookings.loadFailed');
            expect(document.querySelectorAll('.q-notification')).toHaveLength(noticesBefore);
        });

        it('repairs a page that could not be loaded', async () => {
            fetchPublicJsonMock.mockRejectedValue(new Error('offline'));
            const wrapper = await openPage();
            expect(wrapper.text()).toContain('publicCustomerBookings.loadFailed');

            answerWith([booking('open')]);
            await comeBack('online');

            expect(cards(wrapper)).toEqual(['open']);
            expect(wrapper.text()).not.toContain('publicCustomerBookings.loadFailed');
        });

        it('waits for the first answer before it reads them again', async () => {
            let fail = (_: unknown) => {};
            fetchPublicJsonMock.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
            const wrapper = await openPage();

            await comeBack();
            expect(fetchPublicJsonMock).toHaveBeenCalledTimes(1);

            answerWith([booking('open')]);
            fail(new Error('offline'));
            await vi.advanceTimersByTimeAsync(2000);
            await flushPromises();

            expect(cards(wrapper)).toEqual(['open']);
        });

        it('asks to sign in when the session ended in another tab', async () => {
            await mountPage([booking('open')]);
            fetchPublicJsonMock.mockRejectedValue(new JsonRequestError('Unauthenticated.', 401));

            await comeBack();

            expect(replaceMock).toHaveBeenCalledWith({ name: 'public.customer.login' });
        });

        it('leaves an open dialog with its booking and what was chosen, even when the booking was cancelled elsewhere', async () => {
            const wrapper = await mountPage([booking('open'), booking('other')]);
            await wrapper.get('[data-testid="reduce"]').trigger('click');
            await flushPromises();
            await clickInDialog('[aria-label="publicBooking.removeTicket"]');

            answerWith([booking('open', { status: 'cancelled', block_reason: 'cancelled' }), booking('other')]);
            await comeBack();

            expect(cards(wrapper)).toEqual(['other']);
            await clickInDialog('[data-testid="confirm-reduce"]');
            expect(sendPublicJsonMock).toHaveBeenCalledExactlyOnceWith('PATCH', `${BOOKINGS_URL}/open/tickets`, {
                ticket_quantities: { adult: 1, child: 1 },
            });
        });

        it('keeps the focus on the button of a card that changed place', async () => {
            const wrapper = await mountPage([booking('a'), booking('b'), booking('c')]);
            const button = wrapper.findAll<HTMLElement>('[data-testid="change-trip"]')[0].element;
            button.focus();

            answerWith([booking('b'), booking('c'), booking('a')]);
            await comeBack();

            expect(cards(wrapper)).toEqual(['b', 'c', 'a']);
            expect(document.activeElement).toBe(button);
        });

        it('moves the focus to the title when the card that had it is gone', async () => {
            const wrapper = await mountPage([booking('a'), booking('b')]);
            wrapper.findAll<HTMLElement>('[data-testid="change-trip"]')[0].element.focus();

            answerWith([booking('b')]);
            await comeBack();

            expect(document.activeElement).toBe(wrapper.get('h1').element);
        });

        it('moves the focus to the title when the card is gone once the customer keeps the booking after all', async () => {
            const wrapper = await mountPage([booking('a')]);
            const button = wrapper.get<HTMLElement>('[data-testid="cancel"]');
            button.element.focus();
            await button.trigger('click');
            await vi.advanceTimersByTimeAsync(1000);

            answerWith([]);
            await comeBack();
            await clickInDialog('.q-dialog-plugin .q-btn:first-child');
            await vi.advanceTimersByTimeAsync(1000);
            await flushPromises();

            expect(document.activeElement).toBe(wrapper.get('h1').element);
        });
    });

    describe('with a booking on hold', () => {
        const onHold = (id: string, overrides: Record<string, unknown> = {}) =>
            booking(id, { status: 'pending', confirmation_expires_at: '2026-06-01T12:30:00Z', ...overrides });
        const holdCards = (wrapper: Awaited<ReturnType<typeof mountPage>>) =>
            wrapper.findAll('[data-testid="booking-on-hold"]');
        const notices = () => [...document.querySelectorAll('.q-notification')].map((notice) => notice.textContent).join();

        beforeEach(() => {
            vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('offers only to confirm or cancel it, until its deadline in the time zone of the program', async () => {
            const wrapper = await mountPage([onHold('held'), booking('open')]);

            const [card, ...others] = holdCards(wrapper);
            expect(others).toEqual([]);
            expect(card.text()).toContain('Product of held');
            expect(card.text()).toContain('publicCustomerBookings.holdBody 8:30');
            expect(card.findAll('button').map((button) => button.attributes('data-testid'))).toEqual(['confirm', 'cancel']);
            expect(wrapper.findAll('[data-testid="upcoming-booking"]')).toHaveLength(1);
        });

        it('does not say that there is no upcoming booking when one is on hold', async () => {
            const wrapper = await mountPage([onHold('held')]);

            expect(wrapper.text()).not.toContain('publicCustomerBookings.noUpcoming');
        });

        it('confirms it once, however many times the button is pressed', async () => {
            const wrapper = await mountPage([onHold('held')]);
            let answer = () => {};
            sendPublicJsonMock.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)));

            const button = holdCards(wrapper)[0].get('[data-testid="confirm"]');
            await button.trigger('click');
            await button.trigger('click');
            fetchPublicJsonMock.mockResolvedValue({ data: [booking('held')] });
            answer();
            await flushPromises();

            expect(sendPublicJsonMock).toHaveBeenCalledExactlyOnceWith('POST', `${BOOKINGS_URL}/held/confirm`);
            expect(holdCards(wrapper)).toHaveLength(0);
            expect(wrapper.findAll('[data-testid="upcoming-booking"]')).toHaveLength(1);
        });

        it('gives the reason of the server when it can no longer be confirmed', async () => {
            const wrapper = await mountPage([onHold('held')]);
            sendPublicJsonMock.mockRejectedValue(new JsonRequestError('The time has passed.', 422));
            fetchPublicJsonMock.mockResolvedValue({ data: [] });

            await holdCards(wrapper)[0].get('[data-testid="confirm"]').trigger('click');
            await flushPromises();

            expect(notices()).toContain('The time has passed.');
            expect(holdCards(wrapper)).toHaveLength(0);
        });

        it.each([
            ['the server breaks down', new JsonRequestError('Server Error', 500), 'publicCustomerBookings.changeFailed'],
            ['there are too many requests', new JsonRequestError('Too many requests.', 429), 'Too many requests.'],
            ['it is gone', new JsonRequestError('Not found.', 404), 'publicCustomerBookings.holdGone'],
        ])('says what to do when %s', async (_, error, sentence) => {
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            const wrapper = await mountPage([onHold('held')]);
            sendPublicJsonMock.mockRejectedValue(error);

            await holdCards(wrapper)[0].get('[data-testid="confirm"]').trigger('click');
            await flushPromises();

            expect(notices()).toContain(sentence);
            expect(notices()).not.toContain('Server Error');
        });

        it('says that the seats were released when the deadline passes on the page', async () => {
            const wrapper = await mountPage([onHold('held'), booking('open')]);
            fetchPublicJsonMock.mockResolvedValue({ data: [booking('open')] });

            await vi.advanceTimersByTimeAsync(30 * 60_000 + 1100);
            await flushPromises();

            expect(holdCards(wrapper)).toHaveLength(0);
            expect(wrapper.get('[role="status"]').text()).toContain('publicBooking.expiredBody');
        });

        it('shows that it was confirmed elsewhere when the customer comes back to the page', async () => {
            const wrapper = await mountPage([onHold('held')]);
            fetchPublicJsonMock.mockResolvedValue({ data: [booking('held')] });

            await comeBack();

            expect(holdCards(wrapper)).toHaveLength(0);
            expect(wrapper.findAll('[data-testid="upcoming-booking"]')).toHaveLength(1);
            expect(wrapper.get('[role="status"]').text()).toBe('');
        });

        it('keeps showing the bookings when they cannot be read again', async () => {
            const wrapper = await mountPage([onHold('held')]);
            fetchPublicJsonMock.mockRejectedValue(new Error('offline'));

            await comeBack();

            expect(holdCards(wrapper)).toHaveLength(1);
        });
    });
});
