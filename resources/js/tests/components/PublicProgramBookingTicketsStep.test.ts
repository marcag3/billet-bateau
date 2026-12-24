import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import lang from 'quasar/lang/en-US';
import PublicProgramBookingTicketsStep from '../../components/public-program/PublicProgramBookingTicketsStep.vue';

vi.mock('vue-i18n', () => ({
    useI18n: () => ({
        t: (key: string) => key,
    }),
}));

describe('PublicProgramBookingTicketsStep', () => {
    const ticketTypeOptions = [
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
    ];

    function mountStep(props = {}) {
        return mount(PublicProgramBookingTicketsStep, {
            props: {
                ticketTypeOptions,
                formatTicketTypePrice: () => '$25.00',
                canContinue: false,
                ticketErrors: {
                    adult: 'selectionner au moins un billet',
                },
                ticketQuantities: {
                    adult: 0,
                },
                'onUpdate:ticketQuantities': () => { },
                ...props,
            },
            global: {
                plugins: [[Quasar, { lang }]],
            },
        });
    }

    it('shows selected trip product description', () => {
        const wrapper = mount(PublicProgramBookingTicketsStep, {
            props: {
                ticketTypeOptions,
                formatTicketTypePrice: () => '$25.00',
                canContinue: false,
                ticketQuantities: { adult: 0 },
                'onUpdate:ticketQuantities': () => { },
                selectedTrip: {
                    id: 'trip-1',
                    scheduled_departure_at: '2026-06-01T10:00:00Z',
                    capacity: 10,
                    remaining_capacity: 5,
                    product_id: 'prod-1',
                    product_name: 'Sunset cruise',
                    product_description: 'A relaxing evening on the water.',
                    product_banner_url: null,
                    boat_type_id: null,
                    boat_type_name: null,
                    boat_type_banner_url: null,
                    water_route_id: null,
                    water_route_name: null,
                    water_route_duration_minutes: null,
                    water_route_trace_geojson: null,
                    ticket_constraints: null,
                },
            },
            global: {
                plugins: [[Quasar, { lang }]],
            },
        });

        expect(wrapper.text()).toContain('Sunset cruise');
        expect(wrapper.text()).toContain('A relaxing evening on the water.');
    });

    it('shows ticket error only after blur or plus-minus interaction', async () => {
        const errorText = 'selectionner au moins un billet';
        const wrapper = mountStep();
        const qInput = wrapper.findComponent({ name: 'QInput' });

        expect(qInput.props('error')).toBe(false);
        expect(wrapper.text()).not.toContain(errorText);

        qInput.vm.$emit('blur');
        await wrapper.vm.$nextTick();

        expect(qInput.props('error')).toBe(true);
        const input = wrapper.get('input');
        expect(wrapper.get(`[id="${input.attributes('aria-describedby')}"]`).text()).toBe(errorText);

        const secondWrapper = mountStep();
        expect(secondWrapper.text()).not.toContain(errorText);

        await secondWrapper.get('[aria-label="publicBooking.addTicket"]').trigger('click');

        expect(secondWrapper.text()).toContain(errorText);
    });

    it('explains the limits of the trip, and stops adding tickets at its maximum', async () => {
        const wrapper = mountStep({
            ticketTypeOptions: [ticketTypeOptions[0], { ...ticketTypeOptions[0], id: 'child', title: 'Child' }],
            ticketQuantities: { adult: 2, child: 1 },
            ticketErrors: {},
            selectedTrip: {
                remaining_capacity: 5,
                ticket_constraints: { allowed_ticket_type_ids: ['adult', 'child'], min_per_booking: 2, max_per_booking: 3 },
            },
        });
        const addButton = wrapper.get('[aria-label="publicBooking.addTicket"]');

        expect(wrapper.get('[data-testid="booking-limits"]').text()).toBe(
            'publicBooking.minPerBooking publicBooking.maxPerBooking',
        );
        expect(addButton.attributes('aria-disabled')).toBe('true');
        expect(wrapper.get(`[id="${addButton.attributes('aria-describedby')}"]`).text()).toBe(
            'publicBooking.maxPerBooking',
        );
    });

    it('says when the trip has no type left to book online', () => {
        expect(mountStep({ ticketTypeOptions: [] }).text()).toContain('publicBooking.noTicketTypesForTrip');
    });

    it('stops adding tickets at the maximum of the type, and says why', async () => {
        const wrapper = mountStep({
            ticketTypeOptions: [{ ...ticketTypeOptions[0], max_per_purchase: 2 }],
            ticketQuantities: { adult: 2 },
            ticketErrors: {},
        });
        const addButton = wrapper.get('[aria-label="publicBooking.addTicket"]');

        await addButton.trigger('click');

        expect(wrapper.get('input').element.value).toBe('2');
        expect(addButton.attributes('aria-disabled')).toBe('true');
        expect(wrapper.get(`[id="${addButton.attributes('aria-describedby')}"]`).text()).toBe(
            'publicBooking.maxPerType',
        );
    });
});
