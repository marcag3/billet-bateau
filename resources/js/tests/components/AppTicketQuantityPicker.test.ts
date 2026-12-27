import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { createI18n } from 'vue-i18n';
import AppTicketQuantityPicker from '../../components/molecules/AppTicketQuantityPicker.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import type { TicketQuantityEntry } from '../../utilities/public-booking-validation';

enableAutoUnmount(afterEach);

const NOT_WHOLE = "Entrez un nombre entier, 0 ou plus.";

function mountPicker(adults: number, props = {}) {
    /** As the `ref` of a parent. */
    const ticketQuantities = reactive<Record<string, TicketQuantityEntry>>({ adult: adults });
    const wrapper = mount(AppTicketQuantityPicker, {
        attachTo: document.body,
        props: {
            ticketTypeOptions: [
                {
                    id: 'adult',
                    title: 'Adulte',
                    price_cents: 0,
                    is_pay_what_you_can: false,
                    min_per_purchase: 0,
                    max_per_purchase: null,
                    depends_on_ticket_type_id: null,
                    max_per_reference_ticket: null,
                },
            ],
            formatTicketTypePrice: () => 'Gratuit',
            ticketQuantities,
            ...props,
        },
        global: {
            plugins: [[Quasar, quasarOptions], createI18n({ legacy: false, locale: 'fr', messages: { fr } })],
        },
    });
    const input = wrapper.get<HTMLInputElement>('input');
    const press = (label: string) => wrapper.get(`[aria-label="${label}"]`).trigger('click').then(flushPromises);

    return {
        ticketQuantities,
        input,
        /** One key at a time, as a person does. */
        type: async (text: string) => {
            for (let length = 1; length <= text.length; length += 1) {
                await input.setValue(text.slice(0, length));
            }
        },
        add: () => press('Ajouter un billet Adulte'),
        remove: () => press('Retirer un billet Adulte'),
        shown: () => input.element.value,
        /** What a screen reader reads after the name of the field. */
        message: () => {
            const id = input.attributes('aria-describedby');
            return id === undefined ? '' : wrapper.get(`[id="${id}"][role="status"]`).text();
        },
    };
}

describe('AppTicketQuantityPicker', () => {
    it.each(['2,5', '2.5', '-1', '1e2', 'abc'])('keeps « %s » as it was typed, and says next to it what to enter', async (text) => {
        const { type, shown, message, input } = mountPicker(1);

        await type(text);

        expect(shown()).toBe(text);
        expect(message()).toBe(NOT_WHOLE);
        expect(input.attributes('aria-invalid')).toBe('true');
    });

    it.each([
        ['03', 3],
        [' 4 ', 4],
        ['12', 12],
    ])('reads « %s » as a number', async (text, quantity) => {
        const { ticketQuantities, type, message, add, shown } = mountPicker(1);

        await type(text);
        expect(message()).toBe('');
        expect(ticketQuantities).toEqual({ adult: quantity });

        await add();
        expect(shown()).toBe(String(quantity + 1));
    });

    it('counts an empty field as 0, which shows once the field is left', async () => {
        const { type, shown, message, input } = mountPicker(3);

        await input.setValue('');
        expect(shown()).toBe('');
        expect(message()).toBe('');
        input.element.focus();
        input.element.blur();
        await vi.waitFor(() => expect(shown()).toBe('0'));

        await type('2');
        expect(shown()).toBe('2');
    });

    it('goes on from the last whole number with « + » and « − »', async () => {
        const { type, add, remove, shown, message, input } = mountPicker(1);

        await type('2,5');
        await add();
        expect(shown()).toBe('3');
        expect(message()).toBe('');
        expect(input.attributes('aria-invalid')).toBeUndefined();

        await type('2,5');
        await remove();
        expect(shown()).toBe('1');

        await type('abc');
        await remove();
        expect(shown()).toBe('0');
        await type('abc');
        await remove();
        expect(shown()).toBe('0');
        expect(message()).toBe('');
    });

    it('does not pass a limit with « + » from a text that is not a number', async () => {
        const { type, add, shown } = mountPicker(1, { freeSeats: 2 });

        await type('2,5');
        await add();

        expect(shown()).toBe('2');
    });

    it('keeps a number over the maximum, says the maximum, and « − » comes back to it', async () => {
        const { type, remove, shown, message, input } = mountPicker(3, { maxQuantities: { adult: 3 } });

        await type('25');
        expect(shown()).toBe('25');
        expect(message()).toBe('Maximum 3 pour ce type de billet.');
        expect(input.attributes('aria-invalid')).toBe('true');

        await remove();
        expect(shown()).toBe('3');
        expect(message()).toBe('');
    });
});
