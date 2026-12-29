import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import AppCountrySelect from '../../components/molecules/AppCountrySelect.vue';
import { useCustomerSession } from '../../composables/useCustomerSession';
import PublicProgramDetailPage from '../../pages/PublicProgramDetailPage.vue';
import { quasarOptions } from '../../quasar.options';
import { JsonRequestError, ServerUnreachableError, SessionChangedError } from '../../services/http.client';
import { i18n } from '../../utilities/i18n';

const { fetchPublicJsonMock, postPublicJsonMock } = vi.hoisted(() => ({
    fetchPublicJsonMock: vi.fn(),
    postPublicJsonMock: vi.fn(),
}));

vi.mock('../../services/publicApi', () => ({
    fetchPublicJson: fetchPublicJsonMock,
    postPublicJson: postPublicJsonMock,
}));

const trip = (id: string, seats = 10) => ({
    id,
    scheduled_departure_at: '2026-02-01T10:00:00Z',
    capacity: 10,
    remaining_capacity: seats,
    product_id: 'product-1',
    product_name: `Tour ${id}`,
    ticket_constraints: null,
});
const ticketType = (id: string) => ({
    id,
    title: id,
    price_cents: 2500,
    is_pay_what_you_can: false,
    min_per_purchase: 1,
    max_per_purchase: null,
    depends_on_ticket_type_id: null,
    max_per_reference_ticket: null,
});
const createdBooking = (id: string) => ({
    id,
    trip_id: 'trip-1',
    total_tickets: 2,
    contact_name: 'Jane',
    contact_email: 'jane@example.com',
    confirmation_expires_at: null,
    summary: {
        id,
        program_name: 'Harbor',
        product_name: 'Tour trip-1',
        departure_at: '2026-02-01T10:00:00Z',
        timezone: 'America/Toronto',
        ticket_summary: '2 × Adult',
    },
    total: null,
});

const CONTACT_STEP = '/programs/harbor?step=3&trip=trip-1';
const TRIP_GONE = 'The trip you chose is no longer available.';
const BOOKING_HIDDEN = 'The details of this booking are no longer shown here.';

let options: { trips: unknown[]; ticket_types: unknown[]; booking_questions: string[] };
let router: Router;
let wrapper: VueWrapper;

function mountPage(): void {
    wrapper = mount(
        { template: '<router-view />' },
        {
            attachTo: document.body,
            global: {
                plugins: [[Quasar, quasarOptions], i18n, router],
                stubs: {
                    QPage: { template: '<main class="q-page"><slot /></main>' },
                    PublicProgramBookingTripStep: {
                        props: ['tripOptions', 'selectedTripId'],
                        emits: ['continue'],
                        template: `<div><button v-for="option in tripOptions" :key="option.id" :data-testid="option.id"
                            :aria-pressed="option.id === selectedTripId" @click="$emit('continue', option.id)" /></div>`,
                    },
                },
            },
        },
    );
}

async function open(address: string): Promise<void> {
    await router.push(address);
    mountPage();
    await flushPromises();
}

/** The address and the session storage stay, everything else starts again. */
async function reload(): Promise<void> {
    wrapper.unmount();
    mountPage();
    await flushPromises();
}

async function travel(delta: number): Promise<void> {
    router.go(delta);
    await flushPromises();
}

async function press(label: string): Promise<void> {
    await wrapper
        .findAll('button')
        .find((button) => button.text().includes(label))!
        .trigger('click');
    await flushPromises();
}

async function chooseTrip(id = 'trip-1'): Promise<void> {
    await wrapper.get(`[data-testid="${id}"]`).trigger('click');
    await flushPromises();
}

async function chooseTickets(count: number): Promise<void> {
    for (let index = 0; index < count; index += 1) {
        await wrapper.get('[aria-label="Add one Adult ticket"]').trigger('click');
    }
    await flushPromises();
}

const field = (label: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`);
const quantity = () => field('Quantity, Adult').element.value;
const pageText = () => wrapper.text();
const address = () => router.currentRoute.value.fullPath;
const isTripStep = () => wrapper.find('[data-testid="trip-1"], [data-testid="trip-2"]').exists();
const submitButton = () => wrapper.findAll('button').find((button) => button.text() === 'Complete booking')!;

async function fillContact(name = 'Jane', email = 'jane@example.com'): Promise<void> {
    await field('Contact name').setValue(name);
    await field('Contact email').setValue(email);
    await flushPromises();
}

/** From the home page to the contact step, filled. */
async function reachContact(): Promise<void> {
    await open('/');
    await router.push('/programs/harbor');
    await flushPromises();
    await chooseTrip();
    await chooseTickets(2);
    await press('Continue');
    await fillContact();
}

async function book(): Promise<void> {
    await vi.waitFor(() => expect(submitButton().attributes('disabled')).toBeUndefined());
    await submitButton().trigger('submit');
    await vi.waitFor(() => expect(pageText()).toContain('Booking confirmed'));
    await flushPromises();
}

describe('booking steps in the history of the browser', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sessionStorage.clear();
        i18n.global.locale.value = 'en';
        vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        options = {
            trips: [trip('trip-1'), trip('trip-2')],
            ticket_types: [ticketType('Adult')],
            booking_questions: [],
        };
        fetchPublicJsonMock.mockImplementation(async (path: string) =>
            structuredClone({
                data: path.endsWith('/booking-options')
                    ? options
                    : { id: path.includes('river') ? 'program-2' : 'program-1', name: 'Harbor' },
            }),
        );
        postPublicJsonMock.mockResolvedValue({ data: createdBooking('booking-1') });
        const history = createMemoryHistory();
        const { replace } = history;
        // As the history of a browser does: the state of the entry survives a reload.
        history.replace = (to, state) => replace.call(history, to, { ...history.state, ...state });
        router = createRouter({
            history,
            routes: [
                { path: '/', component: { template: '<p>Home</p>' } },
                { path: '/programs/:identifier', component: PublicProgramDetailPage, props: true },
            ],
        });
    });

    afterEach(() => {
        wrapper.unmount();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('goes back from the contact to the tickets, to the trips, then out of the page, and forward again', async () => {
        await reachContact();
        expect(address()).toBe(CONTACT_STEP);

        await travel(-1);
        expect(address()).toBe('/programs/harbor?step=2&trip=trip-1');
        expect(quantity()).toBe('2');

        await travel(-1);
        expect(address()).toBe('/programs/harbor');
        expect(wrapper.get('[data-testid="trip-1"]').attributes('aria-pressed')).toBe('true');

        await travel(2);
        expect(field('Contact name').element.value).toBe('Jane');

        await travel(-3);
        expect(pageText()).toBe('Home');
    });

    it('uses the same entries for the buttons of the page as for those of the browser', async () => {
        await reachContact();

        await press('Back');
        expect(quantity()).toBe('2');
        await press('Continue');
        await wrapper.findAll('.q-stepper__tab[role="button"]')[0].trigger('click');
        await flushPromises();
        expect(isTripStep()).toBe(true);

        await travel(-1);
        expect(pageText()).toBe('Home');
    });

    it('stays on the page when its back button has no step behind it', async () => {
        await open('/programs/harbor?step=2&trip=trip-1');
        await chooseTickets(1);
        await press('Continue');

        await wrapper.findAll('.q-stepper__tab[role="button"]')[0].trigger('click');
        await flushPromises();

        expect(address()).toBe('/programs/harbor');
        expect(isTripStep()).toBe(true);
    });

    it('keeps the trip, the tickets, the contact and the answers through a reload', async () => {
        options.booking_questions = ['Allergies?'];
        await reachContact();
        await field('Allergies?').setValue('None');
        await reload();

        expect(field('Contact name').element.value).toBe('Jane');
        expect(field('Contact email').element.value).toBe('jane@example.com');
        expect(field('Allergies?').element.value).toBe('None');
        expect(pageText()).toContain('Tour trip-1');
        await book();
        expect(postPublicJsonMock).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ trip_id: 'trip-1', ticket_quantities: { Adult: 2 }, custom_answers: ['None'] }),
        );
    });

    it('goes no further with a quantity that is not a whole number, and forgets only it on a reload', async () => {
        options.ticket_types = [ticketType('Adult'), ticketType('Child')];
        await open('/programs/harbor');
        await chooseTrip();
        await field('Quantity, Child').setValue('1');
        await field('Quantity, Adult').setValue('2,5');
        await press('Continue');

        expect(address()).toContain('step=2');
        expect(document.activeElement).toBe(field('Quantity, Adult').element);
        expect(pageText()).toContain('Enter a whole number, 0 or more.');

        await reload();
        expect(quantity()).toBe('0');
        expect(field('Quantity, Child').element.value).toBe('1');
        expect(pageText()).not.toContain('Enter a whole number, 0 or more.');
    });

    it('keeps what is typed when the seats left are read again, and for another trip', async () => {
        await open('/programs/harbor');
        let answer = () => {};
        const optionsWhenAsked = { ...options, trips: [trip('trip-1', 4), trip('trip-2')] };
        fetchPublicJsonMock.mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve({ data: optionsWhenAsked }))));
        await chooseTrip();
        await field('Quantity, Adult').setValue('2,5');
        answer();
        await flushPromises();
        expect(quantity()).toBe('2,5');

        await press('Back');
        await chooseTrip('trip-2');
        expect(quantity()).toBe('2,5');
        expect(pageText()).toContain('Enter a whole number, 0 or more.');
    });

    it('puts nothing personal in the address', async () => {
        await reachContact();
        await book();

        expect(address()).toBe('/programs/harbor?booking=booking-1');
    });

    it.each([
        ['?step=3&trip=trip-1', '?step=2&trip=trip-1'],
        ['?step=9&trip=trip-1', '?step=9&trip=trip-1'],
    ])('opens the tickets for %s without tickets', async (query, expected) => {
        await open(`/programs/harbor${query}`);

        expect(quantity()).toBe('0');
        expect(address()).toBe(`/programs/harbor${expected}`);
        expect(pageText()).not.toContain(TRIP_GONE);
    });

    it.each(['?step=3', '?step=nope', '?trip='])('opens the trips for %s', async (query) => {
        await open(`/programs/harbor${query}`);

        expect(isTripStep()).toBe(true);
        expect(pageText()).not.toContain(TRIP_GONE);
    });

    it.each([
        ['gone', () => [trip('trip-2')]],
        ['full', () => [trip('trip-1', 0), trip('trip-2')]],
    ])('says that the trip is %s after a reload, and keeps the rest', async (_, trips) => {
        await reachContact();
        options.trips = trips();
        await reload();

        expect(isTripStep()).toBe(true);
        expect(wrapper.get('[role="alert"]').text()).toBe(TRIP_GONE);
        expect(address()).toBe('/programs/harbor');

        await chooseTrip('trip-2');
        expect(pageText()).not.toContain(TRIP_GONE);
        expect(quantity()).toBe('2');
        await press('Continue');
        expect(field('Contact name').element.value).toBe('Jane');

        await travel(-3);
        expect(pageText()).toBe('Home');
    });

    it('sees on Back that the trip is gone', async () => {
        await reachContact();
        options.trips = [trip('trip-2')];

        await travel(-1);

        expect(isTripStep()).toBe(true);
        expect(pageText()).toContain(TRIP_GONE);
    });

    it('goes back to the tickets when fewer seats are left than the tickets kept', async () => {
        await reachContact();
        options.trips = [trip('trip-1', 1)];
        await reload();

        expect(address()).toBe('/programs/harbor?step=2&trip=trip-1');
        expect(quantity()).toBe('2');
        expect(pageText()).toContain('You selected more tickets than remain on this trip.');
    });

    it('forgets a ticket type that was removed, and keeps each answer with its question', async () => {
        options.ticket_types = [ticketType('Adult'), ticketType('Child')];
        options.booking_questions = ['Allergies?', 'Language?'];
        await open('/programs/harbor?step=2&trip=trip-1');
        await wrapper.get('[aria-label="Add one Child ticket"]').trigger('click');
        await chooseTickets(1);
        await press('Continue');
        await fillContact();
        await field('Allergies?').setValue('None');
        await field('Language?').setValue('French');

        options.ticket_types = [ticketType('Adult')];
        options.booking_questions = ['Birthday?', 'Language?'];
        await reload();

        expect(field('Birthday?').element.value).toBe('');
        expect(field('Language?').element.value).toBe('French');
        await field('Birthday?').setValue('May');
        await book();
        expect(postPublicJsonMock).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ ticket_quantities: { Adult: 1 }, custom_answers: ['May', 'French'] }),
        );
    });

    it('shows the booking again after a reload, and starts from nothing on Back', async () => {
        await reachContact();
        await book();

        await reload();
        expect(pageText()).toContain('Booking confirmed');
        expect(postPublicJsonMock.mock.calls.filter(([path]) => String(path).endsWith('/harbor/bookings'))).toHaveLength(1);

        await travel(-1);
        expect(quantity()).toBe('0');
        await chooseTickets(1);
        await press('Continue');
        expect(field('Contact name').element.value).toBe('');
        expect(field('Contact email').element.value).toBe('');
    });

    it('shows each booking at its own place in the history', async () => {
        await reachContact();
        await book();
        await press('Book another trip');
        expect(wrapper.findAll('[aria-pressed="true"]')).toEqual([]);
        await chooseTrip();
        await chooseTickets(1);
        await press('Continue');
        await fillContact();
        postPublicJsonMock.mockResolvedValue({ data: createdBooking('booking-2') });
        await book();
        expect(pageText()).toContain('booking-2');

        await travel(-3);
        expect(pageText()).toContain('booking-1');
    });

    it('says that a booking is no longer shown when the browser did not keep it', async () => {
        await open('/programs/harbor?booking=booking-1');

        expect(isTripStep()).toBe(true);
        expect(wrapper.get('[role="alert"]').text()).toContain(BOOKING_HIDDEN);
        expect(address()).toBe('/programs/harbor');
    });

    it('shows the booking when the guest went back while it was being sent', async () => {
        let answer: (payload: unknown) => void = () => undefined;
        postPublicJsonMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        await reachContact();
        await vi.waitFor(() => expect(submitButton().attributes('disabled')).toBeUndefined());
        await submitButton().trigger('submit');
        await vi.waitFor(() => expect(postPublicJsonMock).toHaveBeenCalled());
        await travel(-1);

        answer({ data: createdBooking('booking-1') });
        await flushPromises();
        expect(pageText()).toContain('Booking confirmed');
    });

    it('does not move a guest who left the page while the booking was being sent', async () => {
        let answer: (payload: unknown) => void = () => undefined;
        postPublicJsonMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        await reachContact();
        await vi.waitFor(() => expect(submitButton().attributes('disabled')).toBeUndefined());
        await submitButton().trigger('submit');
        await vi.waitFor(() => expect(postPublicJsonMock).toHaveBeenCalled());
        await travel(-3);
        answer({ data: createdBooking('booking-1') });
        await flushPromises();
        expect(address()).toBe('/');

        await travel(3);
        expect(quantity()).toBe('0');
    });

    it('keeps one booking for each program', async () => {
        await reachContact();
        await router.push('/programs/river?step=2&trip=trip-1');
        await flushPromises();
        expect(quantity()).toBe('0');

        await travel(-1);
        expect(field('Contact name').element.value).toBe('Jane');
    });

    it.each(['{', '{"contact":3}', 'null'])('opens as usual when what was kept is damaged: %s', async (content) => {
        await reachContact();
        Object.keys(sessionStorage).forEach((key) => sessionStorage.setItem(key, content));
        await reload();

        expect(quantity()).toBe('0');
    });

    it('books when the browser refuses to keep anything', async () => {
        vi.stubGlobal('sessionStorage', {
            getItem: () => {
                throw new Error('refused');
            },
            setItem: () => {
                throw new Error('refused');
            },
            removeItem: () => {
                throw new Error('refused');
            },
        });
        await reachContact();
        await travel(-1);
        expect(quantity()).toBe('2');
        await travel(1);
        await book();
    });

    it('comes back to the same step after a failed load', async () => {
        await reachContact();
        const answer = fetchPublicJsonMock.getMockImplementation()!;
        for (const failing of ['/booking-options', '/harbor']) {
            fetchPublicJsonMock.mockImplementation(async (path: string) => {
                if (path.endsWith(failing)) {
                    throw new TypeError('Failed to fetch');
                }
                return answer(path);
            });
            await reload();
            expect(pageText()).toContain('Unable to load');

            fetchPublicJsonMock.mockImplementation(answer);
            await press('Try again');
            expect(address()).toBe(CONTACT_STEP);
            expect(field('Contact name').element.value).toBe('Jane');
        }
    });

    describe('when the answer of the server is lost', () => {
        const BOOK = '/api/public/programs/harbor/bookings';
        const UNREACHABLE = 'The server is out of reach.';
        const CORRECT = '/api/public/bookings/hold/email';
        const ALREADY_MADE = 'Your request had gone through.';

        /** What the server knows, by secret, and how it answers the next requests. */
        let made: Map<string, Record<string, unknown>>;
        let respond: (path: string, answer: () => unknown) => unknown;
        const lose = (path: string, answer: () => unknown): unknown => {
            answer();
            throw new ServerUnreachableError(path);
        };
        const cut = (path: string): unknown => {
            throw new ServerUnreachableError(path);
        };
        const refuse = (status: number) => (path: string, answer: () => unknown) => {
            if (path === BOOK) {
                throw new JsonRequestError('Refused.', status);
            }
            return answer();
        };
        const up = (_path: string, answer: () => unknown): unknown => answer();

        const session = useCustomerSession();
        const signInAs = (email: string | null, name = 'Jane') =>
            session.setFromPayload({ customer: email === null ? null : { name, email } });

        const secrets = () =>
            postPublicJsonMock.mock.calls.filter(([path]) => path === BOOK).map(([, body]) => body.guest_token as string);

        async function submit(): Promise<void> {
            const count = secrets().length;
            await vi.waitFor(() => expect(submitButton().attributes('disabled')).toBeUndefined());
            await submitButton().trigger('submit');
            await vi.waitFor(() => expect(secrets()).toHaveLength(count + 1));
            await flushPromises();
        }

        beforeEach(() => {
            made = new Map();
            respond = up;
            const answer = fetchPublicJsonMock.getMockImplementation()!;
            fetchPublicJsonMock.mockImplementation(async (path: string) =>
                path.endsWith('/prefill') ? { data: { phone: null, country: null, answers: {} } } : answer(path),
            );
            signInAs(null);
            postPublicJsonMock.mockImplementation(async (path: string, body: Record<string, string>) =>
                respond(path, () => {
                    if (path !== BOOK) {
                        const booking = made.get(body.token);
                        if (booking === undefined) {
                            throw new JsonRequestError('Not found.', 404);
                        }
                        if (path === CORRECT) {
                            booking.contact_email = body.contact_email;
                        }
                        return { data: { ...booking, was_already_made: false } };
                    }
                    const wasMade = made.has(body.guest_token);
                    const booking = made.get(body.guest_token) ?? {
                        ...createdBooking(`booking-${made.size + 1}`),
                        contact_name: body.contact_name,
                        contact_email: body.contact_email,
                    };
                    made.set(body.guest_token, booking);
                    return { data: { ...booking, was_already_made: wasMade } };
                }),
            );
        });

        afterEach(() => signInAs(null));

        async function loseTheAnswer(): Promise<void> {
            await reachContact();
            respond = lose;
            await submit();
            respond = up;
        }

        /** Changes the booking that the server made, as the time or staff would. */
        const changeMade = (values: Record<string, unknown>) => Object.assign([...made.values()][0], values);

        it('books once when the guest tries again, and says that the first request had gone through', async () => {
            await reachContact();
            respond = lose;
            await submit();
            expect(pageText()).toContain(UNREACHABLE);

            respond = up;
            await submit();

            expect(made.size).toBe(1);
            expect(secrets()[0]).toMatch(/^[0-9a-f]{64}$/);
            expect(pageText()).toContain('Booking confirmed');
            expect(pageText()).toContain(ALREADY_MADE);
            expect(document.activeElement?.id).toBe('booking-result-title');
            expect(document.activeElement?.hasAttribute('aria-describedby')).toBe(false);
            expect(wrapper.findAll('[role="alert"]').filter((notice) => notice.text().includes(ALREADY_MADE))).toHaveLength(1);
        });

        it('books once when someone else signs in or out on the device before the answer, and the guest tries again', async () => {
            await reachContact();
            respond = (_path, answer) => {
                answer();
                throw new SessionChangedError();
            };
            await submit();
            expect(pageText()).toContain('Try again: you will not get a second booking.');

            respond = up;
            await submit();

            expect(made.size).toBe(1);
            expect(pageText()).toContain(ALREADY_MADE);
        });

        it('gives nothing of the booking to the next guest of the tab', async () => {
            await loseTheAnswer();
            await fillContact('Bob', 'bob@example.com');
            await travel(-1);
            expect(quantity()).toBe('2');
            await travel(1);
            await submit();

            expect(made.size).toBe(2);
            expect(pageText()).toContain('bob@example.com');
            expect(pageText()).not.toContain('jane@example.com');
            expect(pageText()).not.toContain(ALREADY_MADE);
        });

        it.each([
            ['name', 'Jane River', 'jane@example.com'],
            ['address', ' JANE', 'jane@example.org'],
        ])('books once for a guest who corrects their %s, even before a third try', async (_, name, email) => {
            await loseTheAnswer();
            await fillContact(name, email);
            respond = cut;
            await submit();
            await fillContact('Jane River', 'jane@example.org');
            respond = up;
            await submit();

            expect(made.size).toBe(1);
            expect(pageText()).toContain(ALREADY_MADE);
        });

        it.each([
            ['jane@example.com', 'Jane R.'],
            ['jane@work.example', 'Jane'],
        ])('books once for a guest who then signs in as %s', async (email, name) => {
            await loseTheAnswer();
            signInAs(email, name);
            await reload();

            expect(pageText()).toContain(ALREADY_MADE);
            await reload();
            expect(pageText()).toContain(ALREADY_MADE);
            expect(made.size).toBe(1);
        });

        it('waits to know who is signed in before it shows the booking', async () => {
            await loseTheAnswer();
            wrapper.unmount();
            fetchPublicJsonMock.mockRejectedValueOnce(new Error('Failed to fetch'));
            await session.load();
            mountPage();
            await flushPromises();
            expect(pageText()).not.toContain('jane@example.com');

            signInAs('bob@example.com', 'Bob');
            await flushPromises();

            expect(pageText()).not.toContain('jane@example.com');
            expect(field('Contact email').element.value).toBe('bob@example.com');
        });

        it.each([
            ['once for the customer who signed out', 'Jane', 'jane@example.com', 1],
            ['again for someone with the same name', 'Jane', 'other@example.com', 2],
        ])('books %s', async (_, name, email, count) => {
            signInAs('jane@example.com');
            await loseTheAnswer();
            signInAs(null);
            await flushPromises();
            expect(field('Contact name').element.value).toBe('');
            await fillContact(name, email);
            await submit();

            expect(made.size).toBe(count);
            expect(pageText().includes(ALREADY_MADE)).toBe(count === 1);
        });

        it.each([
            ['expired', 'Seats released'],
            ['cancelled', 'Booking cancelled'],
            ['trip_cancelled', 'Trip cancelled'],
            ['departed', 'Trip already departed'],
        ])('keeps what the guest entered when the booking is %s meanwhile', async (status, title) => {
            options.booking_questions = ['Allergies?'];
            await open('/programs/harbor');
            await chooseTrip();
            await chooseTickets(2);
            await press('Continue');
            await fillContact();
            await field('Allergies?').setValue('Nuts');
            respond = lose;
            await submit();
            respond = up;
            changeMade({ status });
            await submit();

            expect(pageText()).toContain(title);
            expect(pageText()).toContain('Your request had gone through, but this booking has ended since.');
            expect(pageText()).not.toContain(ALREADY_MADE);

            await reload();
            await press('Book another trip');
            await chooseTrip();
            expect(quantity()).toBe('2');
            await press('Continue');
            expect(field('Contact name').element.value).toBe('Jane');
            expect(field('Allergies?').element.value).toBe('Nuts');
            await submit();

            expect(made.size).toBe(2);
            expect(pageText()).toContain('Booking confirmed');
            expect(pageText()).not.toContain('Your request had gone through');
        });

        it('stops saying that a change is missing once the guest corrected the address', async () => {
            await loseTheAnswer();
            changeMade({ status: 'pending', confirmation_expires_at: '2099-02-01T10:00:00Z' });
            await submit();
            expect(pageText()).toContain(ALREADY_MADE);

            await press('Correct the address');
            await wrapper.get('input[type="email"]').setValue('jane@example.org');
            await press('Save and send');

            await vi.waitFor(() => expect(pageText()).toContain('sent to jane@example.org'));
            expect(pageText()).not.toContain(ALREADY_MADE);
        });

        it('shows the booking when a gateway answered in place of the server', async () => {
            await reachContact();
            respond = (path, answer) => {
                const booking = answer();
                if (path === BOOK) {
                    throw new JsonRequestError('Bad gateway.', 502);
                }
                return booking;
            };
            await submit();

            expect(pageText()).toContain(ALREADY_MADE);
        });

        it('says nothing more when the first request never arrived', async () => {
            await reachContact();
            respond = cut;
            await submit();
            respond = up;
            await submit();

            expect(pageText()).toContain('booking-1');
            expect(pageText()).not.toContain(ALREADY_MADE);
        });

        it('shows the booking after a reload, although its own seats filled the trip', async () => {
            await reachContact();
            respond = lose;
            await submit();
            options.trips = [trip('trip-1', 0)];

            respond = up;
            await reload();

            expect(pageText()).toContain('Booking confirmed');
            expect(pageText()).toContain(ALREADY_MADE);
            expect(pageText()).not.toContain(TRIP_GONE);
            await reload();
            expect(pageText()).toContain(ALREADY_MADE);
        });

        it('keeps the form after a reload without an answer, and still books once', async () => {
            await reachContact();
            respond = lose;
            await submit();
            await reload();
            expect(field('Contact name').element.value).toBe('Jane');

            respond = up;
            await submit();

            expect(made.size).toBe(1);
            expect(pageText()).toContain(ALREADY_MADE);
        });

        it('books once when the browser refuses to keep anything', async () => {
            const refused = () => {
                throw new Error('refused');
            };
            vi.stubGlobal('sessionStorage', { getItem: refused, setItem: refused, removeItem: refused });
            await reachContact();
            respond = lose;
            await submit();
            respond = up;
            await submit();

            expect(made.size).toBe(1);
        });

        it('shows the booking when the guest goes back to change something', async () => {
            await reachContact();
            respond = lose;
            await submit();

            respond = up;
            await travel(-1);

            expect(pageText()).toContain(ALREADY_MADE);
        });

        it.each([
            ['the program closed', 404],
            ['the guest tried too many times', 429],
        ])('shows the booking when the next try is refused because %s', async (_, status) => {
            await reachContact();
            respond = lose;
            await submit();

            respond = refuse(status);
            await submit();

            expect(pageText()).toContain('Booking confirmed');
            expect(pageText()).not.toContain('Refused.');
        });

        it('shows the booking when the browser sent the request again until the server refused it', async () => {
            await reachContact();
            respond = (path, answer) => {
                const booking = answer();
                if (path === BOOK) {
                    throw new JsonRequestError('Too many requests.', 429);
                }
                return booking;
            };
            await submit();

            expect(pageText()).toContain('Booking confirmed');
        });

        it('gives the refusal of a request that made no booking', async () => {
            await reachContact();
            respond = cut;
            await submit();
            respond = refuse(422);
            await submit();
            expect(pageText()).toContain('Refused.');

            respond = up;
            await submit();
            expect(pageText()).toContain('booking-1');
        });

        it('draws another secret for each booking, not after a refusal', async () => {
            await reachContact();
            respond = refuse(422);
            await submit();
            respond = up;
            await submit();
            await press('Book another trip');
            await chooseTrip();
            await chooseTickets(1);
            await press('Continue');
            await fillContact();
            await submit();

            expect(secrets()[1]).toBe(secrets()[0]);
            expect(new Set(secrets()).size).toBe(2);
            expect(pageText()).toContain('booking-2');
        });

        it('leaves the request of one program out of another', async () => {
            await reachContact();
            respond = lose;
            await submit();
            await router.push('/programs/river?step=2&trip=trip-1');
            await flushPromises();
            respond = up;
            expect(quantity()).toBe('0');

            await travel(-1);
            expect(pageText()).toContain(ALREADY_MADE);
        });

        it('leaves the request of a guest to them when someone else signs in', async () => {
            await loseTheAnswer();
            signInAs('bob@example.com', 'Bob');
            await reload();
            expect(pageText()).not.toContain(ALREADY_MADE);
            await submit();

            expect(made.size).toBe(2);
            expect(pageText()).not.toContain(ALREADY_MADE);
        });
    });

    describe('on a shared device', () => {
        const session = useCustomerSession();
        const signInAs = async (email: string | null) => {
            session.setFromPayload({ customer: email === null ? null : { name: email.split('@')[0], email } });
            await flushPromises();
        };

        it('does not show the contact of the guest who signed out', async () => {
            await signInAs('jane@example.com');
            await reachContact();
            await signInAs(null);
            expect(field('Contact name').element.value).toBe('');

            await reload();
            expect(field('Contact email').element.value).toBe('');
        });

        it('shows the contact of the account that signs in, not of the guest before', async () => {
            await signInAs(null);
            await reachContact();
            await signInAs('bob@example.com');
            await reload();

            expect(field('Contact name').element.value).toBe('bob');
            expect(field('Contact email').element.value).toBe('bob@example.com');
        });

        it('keeps what a guest typed before signing in with the same address', async () => {
            await signInAs(null);
            await reachContact();
            await signInAs('Jane@Example.com');

            expect(field('Contact name').element.value).toBe('Jane');
        });

        it('hides the booking of the guest who signed out', async () => {
            await signInAs('jane@example.com');
            await reachContact();
            await book();
            await signInAs(null);

            expect(pageText()).not.toContain('jane@example.com');
            expect(pageText()).toContain(BOOKING_HIDDEN);
        });
    });

    describe('for a customer who booked before', () => {
        const session = useCustomerSession();
        const signInAs = async (email: string | null) => {
            session.setFromPayload({ customer: email === null ? null : { name: email.split('@')[0], email } });
            await flushPromises();
        };
        const prefill = (values = {}) => ({
            data: {
                email: 'jane@example.com',
                phone: '+33 6 12 34 56 78',
                country: 'FR',
                answers: { 'Allergies?': 'Nuts' },
                ...values,
            },
        });
        /** What the server answers for the customer, which a test can change or hold back. */
        let answerPrefill: () => Promise<unknown>;

        const country = () => wrapper.getComponent(AppCountrySelect);
        const values = () => [
            field('Contact name').element.value,
            field('Contact email').element.value,
            field('Phone (optional)').element.value,
            country().props('modelValue'),
            field('Allergies?').element.value,
        ];
        const FILLED = ['jane', 'jane@example.com', '+33 6 12 34 56 78', 'FR', 'Nuts'];

        const goToContact = async () => {
            await chooseTrip();
            await chooseTickets(2);
            await press('Continue');
        };

        beforeEach(async () => {
            options.booking_questions = ['Allergies?'];
            answerPrefill = async () => prefill();
            const answer = fetchPublicJsonMock.getMockImplementation()!;
            fetchPublicJsonMock.mockImplementation((path: string) =>
                path.endsWith('/prefill') ? answerPrefill() : answer(path),
            );
            await signInAs('jane@example.com');
        });

        it('fills the contact and the answers, and books without typing', async () => {
            await open('/programs/harbor');
            await goToContact();

            expect(values()).toEqual(FILLED);
            await book();
            expect(postPublicJsonMock).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({
                    contact_name: 'jane',
                    contact_email: 'jane@example.com',
                    contact_phone: '+33 6 12 34 56 78',
                    country: 'FR',
                    custom_answers: ['Nuts'],
                }),
            );
        });

        it('leaves the form as it is for a guest, without asking the server', async () => {
            await signInAs(null);
            await open('/programs/harbor');
            await goToContact();

            expect(values()).toEqual(['', '', '', 'CA', '']);
            expect(fetchPublicJsonMock).not.toHaveBeenCalledWith(expect.stringContaining('/prefill'));
        });

        it.each([
            ['does not answer', () => Promise.reject(new Error('Failed to fetch'))],
            ['has nothing', async () => prefill({ phone: null, country: null, answers: [] })],
        ])('leaves the rest empty when the server %s', async (_, answer) => {
            answerPrefill = answer;
            await open('/programs/harbor');
            await goToContact();

            expect(values()).toEqual(['jane', 'jane@example.com', '', 'CA', '']);
            expect(wrapper.find('.q-field--error').exists()).toBe(false);
        });

        it('keeps what the guest typed or chose before the answer', async () => {
            let release = (): void => undefined;
            answerPrefill = () => new Promise((resolve) => (release = () => resolve(prefill())));
            await open('/programs/harbor');
            await goToContact();
            await field('Phone (optional)').setValue('514 555-0100');
            country().vm.$emit('update:modelValue', 'BE');
            await flushPromises();
            country().vm.$emit('update:modelValue', 'CA');
            release();
            await flushPromises();

            expect(values()).toEqual(['jane', 'jane@example.com', '514 555-0100', 'CA', 'Nuts']);
        });

        it('does not fill again what the guest erased, even after a reload', async () => {
            await open('/programs/harbor');
            await goToContact();
            await field('Phone (optional)').setValue('');
            await field('Allergies?').setValue('');
            country().vm.$emit('update:modelValue', 'CA');
            await press('Back');
            await press('Continue');
            const left = ['jane', 'jane@example.com', '', 'CA', ''];
            expect(values()).toEqual(left);

            await reload();
            expect(values()).toEqual(left);
        });

        it('fills the next booking from the one just made', async () => {
            await open('/programs/harbor');
            await goToContact();
            await field('Phone (optional)').setValue('514 555-0100');
            await book();
            answerPrefill = async () => prefill({ phone: '514 555-0100' });
            await press('Book another');
            await goToContact();

            expect(values()).toEqual(['jane', 'jane@example.com', '514 555-0100', 'FR', 'Nuts']);
        });

        it('leaves nothing of the customer who signed out or gave their place to another', async () => {
            await open('/programs/harbor');
            await goToContact();
            await signInAs('bob@example.com');
            // The server still answers for Jane: her session and the page of Bob crossed.
            expect(values()).toEqual(['bob', 'bob@example.com', '', 'CA', '']);

            await signInAs(null);
            expect(values()).toEqual(['', '', '', 'CA', '']);
            expect(sessionStorage.getItem('public-booking:program-1')).not.toMatch(/jane|bob|\+33|Nuts/);
        });
    });
});
