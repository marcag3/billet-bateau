import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import lang from 'quasar/lang/en-US';
import { defineComponent, ref } from 'vue';
import PublicProgramDetailPage from '../../pages/PublicProgramDetailPage.vue';
import { quasarOptions } from '../../quasar.options';

const { fetchPublicJsonMock, postPublicJsonMock } = vi.hoisted(() => ({
    fetchPublicJsonMock: vi.fn(),
    postPublicJsonMock: vi.fn(),
}));

vi.mock('vue-i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-i18n')>()),
    useI18n: () => ({
        locale: { value: 'en-US' },
        t: (key: string, params?: Record<string, string>) => {
            if (key === 'publicBooking.successEmailSent') {
                return `Confirmation sent to ${params?.email}.`;
            }
            if (key === 'publicBooking.bookAnother') {
                return 'Book another trip';
            }
            return key;
        },
    }),
}));

vi.mock('../../services/publicApi', () => ({
    fetchPublicJson: fetchPublicJsonMock,
    postPublicJson: postPublicJsonMock,
    PublicApiRequestError: class PublicApiRequestError extends Error { },
}));

const adult = { id: 'adult', title: 'Adult', price_cents: 3000, is_pay_what_you_can: false };
/** Its price and its trip changed since the page loaded. */
const createdBooking = {
    id: 'booking-1',
    trip_id: 'trip-1',
    total_tickets: 2,
    contact_name: 'Jane',
    contact_email: 'jane@example.com',
    confirmation_expires_at: null,
    summary: {
        id: 'booking-1',
        program_name: 'Program One',
        product_name: 'Product',
        departure_at: '2026-02-02T15:55:00Z',
        timezone: 'America/Toronto',
        ticket_summary: '2 × Adult',
        address: '12 rue du Quai, Québec',
        map_url: 'https://maps.example/quai',
    },
    ticket_types: [adult],
    ticket_quantities: { adult: 2 },
};

describe('PublicProgramDetailPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        fetchPublicJsonMock.mockImplementation(async (path: string) => {
            if (path.endsWith('/booking-options')) {
                return {
                    data: {
                        trips: [
                            {
                                id: 'trip-1',
                                scheduled_departure_at: '2026-02-01T10:00:00Z',
                                capacity: 10,
                                remaining_capacity: 10,
                                product_id: 'product-1',
                                product_name: 'Product',
                                product_description: null,
                                product_banner_url: null,
                                boat_type_id: null,
                                boat_type_name: null,
                                boat_type_banner_url: null,
                                water_route_id: null,
                                water_route_name: null,
                                water_route_duration_minutes: null,
                                water_route_trace_geojson: null,
                            },
                        ],
                        ticket_types: [
                            {
                                id: 'adult',
                                title: 'Adult',
                                price_cents: 2500,
                                is_pay_what_you_can: false,
                                min_per_purchase: 1,
                                max_per_purchase: null,
                                depends_on_ticket_type_id: null,
                                max_per_reference_ticket: null,
                            },
                        ],
                    },
                };
            }

            return {
                data: {
                    id: 'program-1',
                    name: 'Program One',
                    description: 'Desc',
                },
            };
        });

        postPublicJsonMock.mockResolvedValue({ data: createdBooking });
    });

    it('shows booking success confirmation and allows booking another trip', async () => {
        const wrapper = mount(PublicProgramDetailPage, {
            props: {
                identifier: 'program-1',
            },
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
                stubs: {
                    QPage: {
                        template: '<div><slot /></div>',
                    },
                    QStepper: {
                        template: '<div><slot /></div>',
                    },
                    QStep: {
                        template: '<div><slot /></div>',
                    },
                    PublicProgramBookingTripStep: {
                        template:
                            '<button data-testid="trip-continue" @click="$emit(\'continue\', \'trip-1\')">Continue</button>',
                    },
                    PublicProgramBookingTicketsStep: true,
                    PublicProgramBookingContactStep: {
                        template: '<div />',
                    },
                },
            },
        });

        await flushPromises();
        await wrapper.get('[data-testid="trip-continue"]').trigger('click');
        expect(wrapper.text()).toContain('arrivalNotice.instruction');

        (wrapper.vm as unknown as { createdBooking: unknown }).createdBooking = createdBooking;
        await wrapper.vm.$nextTick();

        expect(wrapper.text()).toContain('publicBooking.successTitle');
        expect(wrapper.text()).toContain('booking-1');
        expect(wrapper.text()).toContain('Confirmation sent to jane@example.com.');
        expect(wrapper.text()).toContain('Book another trip');

        (wrapper.vm as unknown as { createdBooking: Record<string, unknown> }).createdBooking = {
            ...createdBooking,
            confirmation_expires_at: '2026-02-01T09:30:00Z',
        };
        await wrapper.vm.$nextTick();
        expect(wrapper.text()).toContain('publicBooking.pendingTitle');
        expect(wrapper.text()).not.toContain('Confirmation sent to');
        expect(wrapper.text()).toContain('arrivalNotice.instruction');
    });

    it('opens each step at the top of the page, with the focus on its title, and goes back from its header', async () => {
        const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        const wrapper = mount(PublicProgramDetailPage, {
            props: { identifier: 'program-1' },
            attachTo: document.body,
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
                stubs: {
                    QPage: { template: '<div><slot /></div>' },
                    PublicProgramBookingTripStep: {
                        template: '<button data-testid="trip-continue" @click="$emit(\'continue\', \'trip-1\')" />',
                    },
                    PublicProgramBookingTicketsStep: true,
                    PublicProgramBookingContactStep: true,
                },
            },
        });
        await flushPromises();
        expect(document.activeElement).toBe(document.body);
        expect(scrollTo).not.toHaveBeenCalled();

        await wrapper.get('[data-testid="trip-continue"]').trigger('click');
        await flushPromises();
        expect(document.activeElement?.tagName).toBe('H2');
        expect(document.activeElement?.textContent).toContain('publicBooking.stepTickets');
        expect(scrollTo).toHaveBeenCalledTimes(1);
        expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });

        const doneSteps = wrapper.findAll('.q-stepper__tab[role="button"]');
        expect(doneSteps.map((tab) => tab.text())).toEqual([expect.stringContaining('publicBooking.stepDone')]);
        await doneSteps[0].trigger('click');
        await flushPromises();
        expect(document.activeElement?.textContent).toContain('publicBooking.stepTrip');
        expect(wrapper.find('[data-testid="trip-continue"]').exists()).toBe(true);

        wrapper.unmount();
        scrollTo.mockRestore();
    });

    it('sums up the trip, the tickets and the total before booking, then the booking as the server made it', async () => {
        vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
        const wrapper = mount(PublicProgramDetailPage, {
            props: { identifier: 'program-1' },
            attachTo: document.body,
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
                stubs: {
                    QPage: { template: '<div><slot /></div>' },
                    PublicProgramBookingTripStep: {
                        template: '<button data-testid="trip-continue" @click="$emit(\'continue\', \'trip-1\')" />',
                    },
                },
            },
        });
        const text = () => wrapper.text().replace(/\s/g, ' ');
        const summary = () => wrapper.getComponent({ name: 'PublicBookingSummary' }).text().replace(/\s+/g, ' ');
        const press = async (label: string) => {
            await wrapper.findAll('button').find((button) => button.text().includes(label))!.trigger('click');
            await flushPromises();
        };
        await flushPromises();
        await wrapper.get('[data-testid="trip-continue"]').trigger('click');
        await flushPromises();
        expect(summary()).toContain('$0.00');

        await wrapper.get('[aria-label="publicBooking.addTicket"]').trigger('click');
        await wrapper.get('[aria-label="publicBooking.addTicket"]').trigger('click');
        const chosen = ['Product', 'Sunday, February 1, 2026 at 5:00 AM', '2 × Adult', '$50.00'];
        chosen.forEach((part) => expect(summary()).toContain(part));

        await press('publicBooking.continue');
        chosen.forEach((part) => expect(summary()).toContain(part));

        const contactStep = wrapper.getComponent({ name: 'PublicProgramBookingContactStep' });
        contactStep.vm.$emit('update:contactName', 'Jane');
        contactStep.vm.$emit('update:contactEmail', 'jane@example.com');
        contactStep.vm.$emit('submit');
        await vi.waitFor(() => expect(text()).toContain('publicBooking.successTitle'));
        ['Monday, February 2, 2026 at 10:55 AM', '2 × Adult', '$60.00', '12 rue du Quai, Québec'].forEach((part) =>
            expect(summary()).toContain(part),
        );

        await press('Book another trip');
        await wrapper.get('[data-testid="trip-continue"]').trigger('click');
        await flushPromises();
        expect(summary()).toContain('$0.00');
        expect(summary()).not.toContain('2 × Adult');

        wrapper.unmount();
    });

    it('sends a booking without a phone number', async () => {
        const passthrough = { template: '<div><slot /></div>' };
        const wrapper = mount(PublicProgramDetailPage, {
            props: { identifier: 'program-1' },
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
                stubs: {
                    QPage: passthrough,
                    QStepper: passthrough,
                    QStep: passthrough,
                    PublicProgramBookingTripStep: {
                        template: '<button data-testid="trip-continue" @click="$emit(\'continue\', \'trip-1\')" />',
                    },
                    PublicProgramBookingTicketsStep: true,
                    PublicProgramBookingContactStep: defineComponent({
                        name: 'ContactStepStub',
                        emits: ['update:contactName', 'update:contactEmail', 'submit'],
                        template: '<div />',
                    }),
                },
            },
        });
        await flushPromises();
        await wrapper.get('[data-testid="trip-continue"]').trigger('click');
        const contactStep = wrapper.getComponent({ name: 'ContactStepStub' });

        contactStep.vm.$emit('update:contactName', 'Jane');
        contactStep.vm.$emit('update:contactEmail', 'jane@example.com');
        contactStep.vm.$emit('submit');

        await vi.waitFor(() =>
            expect(postPublicJsonMock).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({ contact_email: 'jane@example.com', contact_phone: null }),
            ),
        );
    });

    it('neither offers nor sends a type that the trip does not allow', async () => {
        const { data } = await fetchPublicJsonMock('/booking-options');
        const [trip] = data.trips;
        const adult = { ...data.ticket_types[0], depends_on_ticket_type_id: null, max_per_reference_ticket: null };
        const constraints = { allowed_ticket_type_ids: ['adult', 'deleted'], min_per_booking: 1, max_per_booking: null };
        fetchPublicJsonMock.mockImplementation(async (path: string) => ({
            data: path.endsWith('/booking-options')
                ? {
                      trips: [
                          { ...trip, ticket_constraints: null },
                          { ...trip, id: 'trip-2', ticket_constraints: constraints },
                      ],
                      ticket_types: [adult, { ...adult, id: 'child', title: 'Child' }],
                  }
                : { id: 'program-1', name: 'Program One' },
        }));
        const passthrough = { template: '<div><slot /></div>' };
        const stub = (name: string, props: string[]) =>
            defineComponent({
                name,
                props,
                emits: ['continue', 'update:ticketQuantities', 'update:contactName', 'update:contactEmail', 'submit'],
                template: '<div />',
            });
        const wrapper = mount(PublicProgramDetailPage, {
            props: { identifier: 'program-1' },
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
                stubs: {
                    QPage: passthrough,
                    QStepper: passthrough,
                    QStep: passthrough,
                    PublicProgramBookingTripStep: stub('TripStep', []),
                    PublicProgramBookingTicketsStep: stub('TicketsStep', ['ticketTypeOptions', 'canContinue']),
                    PublicProgramBookingContactStep: stub('ContactStep', []),
                },
            },
        });
        await flushPromises();
        const tripStep = wrapper.getComponent({ name: 'TripStep' });
        const ticketsStep = wrapper.getComponent({ name: 'TicketsStep' });
        const offeredIds = () => (ticketsStep.props('ticketTypeOptions') as { id: string }[]).map(({ id }) => id);

        // Chosen on a trip that allows both, before going back for the other trip.
        tripStep.vm.$emit('continue', 'trip-1');
        ticketsStep.vm.$emit('update:ticketQuantities', { adult: 1, child: 2 });
        await flushPromises();
        expect(offeredIds()).toEqual(['adult', 'child']);

        tripStep.vm.$emit('continue', 'trip-2');
        await flushPromises();
        expect(offeredIds()).toEqual(['adult']);
        expect(ticketsStep.props('canContinue')).toBe(true);

        const contactStep = wrapper.getComponent({ name: 'ContactStep' });
        contactStep.vm.$emit('update:contactName', 'Jane');
        contactStep.vm.$emit('update:contactEmail', 'jane@example.com');
        contactStep.vm.$emit('submit');
        await vi.waitFor(() =>
            expect(postPublicJsonMock).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({ trip_id: 'trip-2', ticket_quantities: { adult: 1 } }),
            ),
        );
    });

    it('reloads booking options when booking another trip', async () => {
        let bookingOptionsFetchCount = 0;

        fetchPublicJsonMock.mockImplementation(async (path: string) => {
            if (path.endsWith('/booking-options')) {
                bookingOptionsFetchCount += 1;

                return {
                    data: {
                        trips: [
                            {
                                id: 'trip-1',
                                scheduled_departure_at: '2026-02-01T10:00:00Z',
                                capacity: 10,
                                remaining_capacity: bookingOptionsFetchCount === 1 ? 10 : 8,
                                product_id: 'product-1',
                                product_name: 'Product',
                                product_description: null,
                                product_banner_url: null,
                                boat_type_id: null,
                                boat_type_name: null,
                                boat_type_banner_url: null,
                                water_route_id: null,
                                water_route_name: null,
                                water_route_duration_minutes: null,
                                water_route_trace_geojson: null,
                            },
                        ],
                        ticket_types: [
                            {
                                id: 'adult',
                                title: 'Adult',
                                price_cents: 2500,
                                is_pay_what_you_can: false,
                                min_per_purchase: 1,
                                max_per_purchase: null,
                            },
                        ],
                    },
                };
            }

            return {
                data: {
                    id: 'program-1',
                    name: 'Program One',
                    description: 'Desc',
                },
            };
        });

        const wrapper = mount(PublicProgramDetailPage, {
            props: {
                identifier: 'program-1',
            },
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
                stubs: {
                    QPage: {
                        template: '<div><slot /></div>',
                    },
                    QStepper: {
                        template: '<div><slot /></div>',
                    },
                    QStep: {
                        template: '<div><slot /></div>',
                    },
                    PublicProgramBookingTripStep: {
                        template:
                            '<div data-testid="remaining-capacity">{{ tripOptions[0]?.remaining_capacity }}</div>',
                        props: ['tripOptions'],
                    },
                    PublicProgramBookingTicketsStep: true,
                    PublicProgramBookingContactStep: {
                        template: '<div />',
                    },
                },
            },
        });

        await flushPromises();
        expect(bookingOptionsFetchCount).toBe(1);
        expect(wrapper.get('[data-testid="remaining-capacity"]').text()).toBe('10');

        (wrapper.vm as unknown as { createdBooking: unknown }).createdBooking = createdBooking;
        await wrapper.vm.$nextTick();

        await wrapper.get('[data-testid="book-another"]').trigger('click');
        await flushPromises();

        expect(bookingOptionsFetchCount).toBe(2);
        expect(wrapper.get('[data-testid="remaining-capacity"]').text()).toBe('8');
    });

    it('keeps trip filters when returning to step 1', async () => {
        const TripStepStub = defineComponent({
            name: 'TripStepStub',
            emits: ['continue'],
            setup() {
                const selectedProductId = ref('');
                const selectedDateYmd = ref('');

                const setTripFilters = (): void => {
                    selectedProductId.value = 'product-1';
                    selectedDateYmd.value = '2026-02-01';
                };

                return {
                    selectedProductId,
                    selectedDateYmd,
                    setTripFilters,
                };
            },
            template: `
                <div>
                    <div data-testid="trip-filters">{{ selectedProductId }}|{{ selectedDateYmd }}</div>
                    <button
                        data-testid="set-trip-filters"
                        @click="setTripFilters"
                    >
                        Set trip filters
                    </button>
                    <button data-testid="trip-continue" @click="$emit('continue', 'trip-1')">
                        Continue
                    </button>
                </div>
            `,
        });

        const wrapper = mount(PublicProgramDetailPage, {
            props: {
                identifier: 'program-1',
            },
            global: {
                plugins: [[Quasar, { ...quasarOptions, lang }]],
                stubs: {
                    QPage: {
                        template: '<div><slot /></div>',
                    },
                    QStepper: {
                        template: '<div><slot /></div>',
                    },
                    QStep: {
                        template: '<div><slot /></div>',
                    },
                    PublicProgramBookingTripStep: TripStepStub,
                    PublicProgramBookingTicketsStep: {
                        template: '<button data-testid="tickets-back" @click="$emit(\'back\')">Back</button>',
                    },
                    PublicProgramBookingContactStep: {
                        template: '<div />',
                    },
                },
            },
        });

        await flushPromises();

        await wrapper.get('[data-testid="set-trip-filters"]').trigger('click');
        expect(wrapper.get('[data-testid="trip-filters"]').text()).toBe('product-1|2026-02-01');

        await wrapper.get('[data-testid="trip-continue"]').trigger('click');
        await wrapper.get('[data-testid="tickets-back"]').trigger('click');
        await wrapper.vm.$nextTick();

        expect(wrapper.get('[data-testid="trip-filters"]').text()).toBe('product-1|2026-02-01');
    });
});
