import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n } from 'vue-i18n';
import AppControlPanelWalkInBookingDialog from '../../components/control-panel/AppControlPanelWalkInBookingDialog.vue';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';

enableAutoUnmount(afterEach);

function ticketType(id: string, title: string): BookingTicketTypeOption {
    return {
        id,
        title,
        price_cents: 2500,
        is_pay_what_you_can: false,
        min_per_purchase: 0,
        max_per_purchase: null,
        depends_on_ticket_type_id: null,
        max_per_reference_ticket: null,
    };
}

async function openDialog() {
    const wrapper = mount(AppControlPanelWalkInBookingDialog, {
        attachTo: document.body,
        props: {
            open: false,
            ticketTypeOptions: [ticketType('adult', 'Adulte'), ticketType('child', 'Enfant')],
            formatTicketTypePrice: () => '25,00 $',
            bookingQuestions: ['Allergies ?'],
            departure: '12 h',
            unavailableReason: '',
            bookedCount: 2,
            tripCapacity: 10,
        },
        global: {
            plugins: [
                [Quasar, quasarOptions],
                createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
            ],
        },
    });
    await wrapper.setProps({ open: true });
    await flushPromises();

    return wrapper;
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
const text = () => dialog().textContent?.replace(/\s+/g, ' ');
const field = (label: string) => dialog().querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
const button = (label: string) => dialog().querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;

async function type(label: string, value: string): Promise<void> {
    field(label).value = value;
    field(label).dispatchEvent(new Event('input'));
    await flushPromises();
}

async function submit(times = 1): Promise<void> {
    for (let count = 0; count < times; count++) {
        dialog().querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    }
    // vee-validate waits a few milliseconds to group its validations.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await flushPromises();
}

describe('AppControlPanelWalkInBookingDialog', () => {
    it('names the trip and its free seats, and starts with one ticket of the first type', async () => {
        const wrapper = await openDialog();

        expect(text()).toContain('Départ de 12 h · 8 places libres');
        expect(field('Quantité, Adulte').value).toBe('1');
        expect(field('Quantité, Enfant').value).toBe('0');

        await wrapper.setProps({ bookedCount: 9 });

        expect(text()).toContain('Départ de 12 h · 1 place libre');
        expect(button('Ajouter un billet Adulte').getAttribute('aria-disabled')).toBe('true');
        expect(text()).toContain("Il n'y a plus d'autre place libre.");
    });

    it('shows the errors of the tickets, the contact and the questions together, and goes to the first', async () => {
        const wrapper = await openDialog();
        button('Retirer un billet Adulte').click();

        await submit();

        expect(text()).toContain('Sélectionnez au moins un billet.');
        expect(text()).toContain('Le nom du contact est requis.');
        expect(text()).toContain('Cette réponse est requise.');
        expect(document.activeElement).toBe(field('Quantité, Adulte'));

        button('Ajouter un billet Adulte').click();
        await submit();

        expect(document.activeElement).toBe(field('Nom du contact'));
        expect(wrapper.emitted('confirm')).toBeUndefined();
    });

    it('sends one booking for a double tap', async () => {
        const wrapper = await openDialog();
        await type('Nom du contact', ' Sam ');
        await type('Allergies ?', 'Non');

        await submit(2);

        expect(wrapper.emitted('confirm')).toEqual([
            [
                {
                    ticketQuantities: { adult: 1, child: 0 },
                    contactName: 'Sam',
                    contactEmail: null,
                    contactPhone: null,
                    country: 'CA',
                    customFieldMap: { 'Allergies ?': 'Non' },
                },
            ],
        ]);
    });

    it('refuses to send when another device takes the seats, and keeps what was typed', async () => {
        const wrapper = await openDialog();
        await type('Nom du contact', 'Sam');
        await type('Allergies ?', 'Non');
        await type('Quantité, Adulte', '3');

        await wrapper.setProps({ bookedCount: 8, bookingQuestions: ['Allergies ?'] });

        expect(text()).toContain("Il n'y a pas assez de places libres pour les billets choisis.");
        expect(field('Quantité, Adulte').value).toBe('3');
        expect(field('Allergies ?').value).toBe('Non');

        await submit();
        expect(wrapper.emitted('confirm')).toBeUndefined();

        await wrapper.setProps({ bookedCount: 7 });
        await submit();
        expect(wrapper.emitted('confirm')).toHaveLength(1);
    });

    it('refuses to send once the trip has left', async () => {
        const wrapper = await openDialog();
        await type('Nom du contact', 'Sam');
        await type('Allergies ?', 'Non');

        await wrapper.setProps({ unavailableReason: 'Cette sortie est partie.' });
        await submit();

        expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('Cette sortie est partie.');
        expect(field('Nom du contact').value).toBe('Sam');
        expect(wrapper.emitted('confirm')).toBeUndefined();
    });
});
