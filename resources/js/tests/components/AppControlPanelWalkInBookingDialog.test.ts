import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import AppControlPanelWalkInBookingDialog from '../../components/control-panel/AppControlPanelWalkInBookingDialog.vue';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button as namedButton } from '../mocks/dialogs';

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

async function openDialog(props = {}) {
    const wrapper = mount(AppControlPanelWalkInBookingDialog, {
        attachTo: document.body,
        props: {
            open: false,
            ticketTypeOptions: [ticketType('adult', 'Adulte'), ticketType('child', 'Enfant')],
            formatTicketTypePrice: () => '25,00 $',
            bookingQuestions: ['Allergies ?'],
            departure: '12 h',
            otherDayNotice: '',
            unavailableReason: '',
            bookedCount: 2,
            tripCapacity: 10,
            ticketConstraints: null,
            ...props,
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

/** The names of the buttons that send, the main one last, in blue and sent by Enter. */
const actions = () =>
    [...dialog().querySelectorAll<HTMLButtonElement>('.q-card__actions button')]
        .map((element) => ({
            label: element.textContent?.trim(),
            isMain: element.type === 'submit' && element.classList.contains('bg-primary'),
        }))
        .slice(1);
/** What a screen reader announces about the price. */
const total = () =>
    [...dialog().querySelectorAll('[role="status"]')]
        .map((status) => status.textContent?.replace(/\s+/g, ' ').trim())
        .find((status) => status?.startsWith('Total'));

/** The form validates later: wait for the result with `vi.waitFor`. */
function submit(): void {
    dialog().querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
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

        submit();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('Quantité, Adulte')));
        expect(text()).toContain('Sélectionnez au moins un billet.');
        expect(text()).toContain('Le nom du contact est requis.');
        expect(text()).toContain('Cette réponse est requise.');

        button('Ajouter un billet Adulte').click();
        submit();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('Nom du contact')));
        expect(wrapper.emitted('confirm')).toBeUndefined();
    });

    it('starts with a type that the trip allows, and only warns outside its constraints', async () => {
        const wrapper = await openDialog({
            bookingQuestions: [],
            ticketConstraints: {
                allowed_ticket_type_ids: ['child'],
                min_per_booking: 1,
                max_per_booking: 1,
                notes: 'Groupe scolaire',
            },
        });
        expect(field('Quantité, Enfant').value).toBe('1');
        expect(text()).not.toContain('Hors des contraintes');

        button('Ajouter un billet Adulte').click();
        await flushPromises();

        expect(text()).toContain('Hors des contraintes de cette sortie. Vous pouvez continuer quand même.');
        expect(text()).toContain('Type de billet non permis : Adulte.');
        expect(text()).toContain('Maximum de billets par réservation : 1.');
        expect(text()).toContain('Note : Groupe scolaire');

        await type('Nom du contact', 'Sam');
        submit();

        await vi.waitFor(() => expect(wrapper.emitted('confirm')).toBeDefined());
        expect(wrapper.emitted('confirm')?.[0]).toMatchObject([{ ticketQuantities: { adult: 1, child: 1 } }]);
    });

    it('sends one booking for a double tap', async () => {
        const wrapper = await openDialog();
        await type('Nom du contact', ' Sam ');
        await type('Allergies ?', 'Non');

        submit();
        // `QForm` drops the first of two submits in the same tick: let it pass the first one on.
        await flushPromises();
        submit();
        await vi.waitFor(() => expect(wrapper.emitted('confirm')).toBeDefined());

        // The answer to a later submit shows that the second tap was handled too.
        await type('Nom du contact', '');
        submit();
        await vi.waitFor(() => expect(text()).toContain('Le nom du contact est requis.'));

        expect(wrapper.emitted('confirm')).toEqual([
            [
                {
                    ticketQuantities: { adult: 1, child: 0 },
                    contactName: 'Sam',
                    contactEmail: null,
                    contactPhone: null,
                    country: 'CA',
                    customFieldMap: { 'Allergies ?': 'Non' },
                    boards: true,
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

        expect(document.activeElement).not.toBe(field('Quantité, Adulte'));
        submit();
        await vi.waitFor(() => expect(document.activeElement).toBe(field('Quantité, Adulte')));
        expect(wrapper.emitted('confirm')).toBeUndefined();

        await wrapper.setProps({ bookedCount: 7 });
        submit();
        await vi.waitFor(() => expect(wrapper.emitted('confirm')).toHaveLength(1));
    });

    it('refuses to send once the trip has left', async () => {
        const wrapper = await openDialog();
        await type('Allergies ?', 'Non');
        submit();
        await vi.waitFor(() => expect(text()).toContain('Le nom du contact est requis.'));

        await wrapper.setProps({ unavailableReason: 'Cette sortie est partie.' });
        // Sent at once, so that the same validation clears the error and answers the submit.
        const typed = type('Nom du contact', 'Sam');
        submit();
        await typed;
        await vi.waitFor(() => expect(text()).not.toContain('Le nom du contact est requis.'));
        await flushPromises();

        expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('Cette sortie est partie.');
        expect(field('Nom du contact').value).toBe('Sam');
        expect(wrapper.emitted('confirm')).toBeUndefined();
    });

    it('adds up the tickets at each change, and announces it', async () => {
        await openDialog({
            ticketTypeOptions: [ticketType('adult', 'Adulte'), { ...ticketType('child', 'Enfant'), price_cents: 0 }],
        });
        expect(total()).toBe('Total à encaisser : 25,00 $');

        button('Ajouter un billet Adulte').click();
        button('Ajouter un billet Enfant').click();
        await flushPromises();
        expect(total()).toBe('Total à encaisser : 50,00 $');

        await type('Quantité, Adulte', '0');
        expect(total()).toBe('Total à encaisser : Gratuit');
    });

    it.each([
        ['today', '', 'Enregistrer et embarquer', 'Enregistrer'],
        ['another day', "Cette sortie n'est pas aujourd'hui.", 'Enregistrer', 'Enregistrer et embarquer'],
    ])('has a main action for a trip of %s, and the other one sends what it says', async (_day, otherDayNotice, main, other) => {
        const wrapper = await openDialog({ otherDayNotice });
        expect(actions()).toEqual([
            { label: other, isMain: false },
            { label: main, isMain: true },
        ]);

        namedButton(other).click();
        await vi.waitFor(() => expect(text()).toContain('Le nom du contact est requis.'));
        expect(text()).toContain('Cette réponse est requise.');
        expect(wrapper.emitted('confirm')).toBeUndefined();

        await type('Nom du contact', 'Sam');
        await type('Allergies ?', 'Non');
        namedButton(other).click();
        submit();
        await vi.waitFor(() => expect(wrapper.emitted('confirm')).toBeDefined());
        await flushPromises();

        expect(wrapper.emitted('confirm')).toHaveLength(1);
        expect(wrapper.emitted('confirm')?.[0]).toMatchObject([{ boards: other === 'Enregistrer et embarquer' }]);
    });
});
