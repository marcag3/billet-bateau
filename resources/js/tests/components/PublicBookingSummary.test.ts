import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import PublicBookingSummary from '../../components/molecules/PublicBookingSummary.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';

vi.mock('vue-i18n', () => ({
    useI18n: () => ({
        locale: { value: 'fr' },
        t: (key: string) =>
            key.split('.').reduce<unknown>((texts, part) => (texts as Record<string, unknown>)[part], fr) as string,
    }),
}));

const booking = {
    productName: 'Rabaska',
    departureAt: '2027-01-01T05:30:00Z',
    timezone: 'America/Toronto',
    ticketSummary: '2 × Adulte',
};
const ticketType = (id: string, cents: number | null, isPayWhatYouCan = false) => ({
    id,
    title: id,
    price_cents: cents,
    is_pay_what_you_can: isPayWhatYouCan,
});
const PAYMENT_NOTE = 'Rien à payer maintenant : le paiement se fait sur place.';

function mountSummary(props: Record<string, unknown> = {}) {
    const wrapper = mount(PublicBookingSummary, {
        props: { booking, isCompact: true, ...props } as InstanceType<typeof PublicBookingSummary>['$props'],
        global: { plugins: [[Quasar, quasarOptions]] },
    });

    return { wrapper, text: () => wrapper.text().replace(/\s/g, ' ') };
}

describe('PublicBookingSummary', () => {
    it('gives the day of the week, the date and the time of the program, past midnight too', () => {
        expect(mountSummary().text()).toContain('vendredi 1 janvier 2027 à 00 h 30');
    });

    it('gives the total, says how to pay, and announces only the total when it changes', async () => {
        const { wrapper, text } = mountSummary({
            price: { ticketTypes: [ticketType('adult', 2500), ticketType('child', 0)], quantities: { adult: 2, child: 1 } },
            announcesTotal: true,
        });

        expect(text()).toContain('50,00 $');
        expect(text()).toContain(PAYMENT_NOTE);
        expect(wrapper.findAll('[role="status"]')).toHaveLength(1);
        expect(wrapper.get('[role="status"]').text().replace(/\s/g, ' ')).toBe('Total50,00 $');
    });

    it.each([
        ['everything is free', { child: 1 }, false],
        ['nothing is chosen', {}, false],
        ['guests set the price', { open: 1 }, true],
    ])('says how to pay only when there is something to pay: %s', (_case, quantities, isExpected) => {
        const { text } = mountSummary({
            price: {
                ticketTypes: [ticketType('adult', 2500), ticketType('child', 0), ticketType('open', null, true)],
                quantities,
            },
        });

        expect(text().includes(PAYMENT_NOTE)).toBe(isExpected);
    });

    it('links the address to a map, and shows no line without a value', () => {
        const { wrapper, text } = mountSummary({
            booking: { ...booking, address: '12 rue du Quai, Québec', mapUrl: 'https://www.google.com/maps/search/?api=1&query=quai' },
        });

        expect(text()).toContain('12 rue du Quai, Québec');
        expect(wrapper.get('a').attributes('href')).toBe('https://www.google.com/maps/search/?api=1&query=quai');

        const without = mountSummary();
        expect(without.text()).not.toContain('Adresse');
        expect(without.text()).not.toContain('Référence');
        expect(without.text()).not.toContain('Total');
        expect(without.wrapper.find('a').exists()).toBe(false);
    });
});
