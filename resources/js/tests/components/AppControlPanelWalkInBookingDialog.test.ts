import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import AppControlPanelWalkInBookingDialog from '../../components/control-panel/AppControlPanelWalkInBookingDialog.vue';
import type { WalkInBookingConfirmPayload } from '../../components/control-panel/AppControlPanelWalkInBookingDialog.vue';
import type { GuestSuggestion } from '../../composables/useGuestSuggestions';
import type { BookingTicketTypeOption } from '../../models/public-booking/public-booking.types';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button as namedButton, pressEscape, question } from '../mocks/dialogs';
import { cardSeats } from '../mocks/card-seats';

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

/** Of the ten seats of the trip. */
const seatsTaken = (taken: number) => cardSeats({ capacity: 10, passengers: Array(taken).fill({}) }).seats;

/** The sales that the dialog sent. The device saves them at once, unless a test says otherwise. */
const sell = vi.fn<(sale: WalkInBookingConfirmPayload) => Promise<boolean>>();
beforeEach(() => {
    sell.mockReset().mockResolvedValue(true);
});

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
            seats: seatsTaken(2),
            ticketConstraints: null,
            suggestGuests: () => [],
            onConfirm: sell,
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

        await wrapper.setProps({ seats: seatsTaken(9) });

        expect(text()).toContain('Départ de 12 h · 1 place libre');
        expect(button('Ajouter un billet Adulte').getAttribute('aria-disabled')).toBe('true');
        expect(text()).toContain("Il n'y a plus d'autre place libre.");
    });

    it('shows the errors of the tickets, the contact and the questions together, and goes to the first', async () => {
        await openDialog();
        button('Retirer un billet Adulte').click();

        submit();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('Quantité, Adulte')));
        expect(text()).toContain('Sélectionnez au moins un billet.');
        expect(text()).toContain('Le nom du contact est requis.');
        expect(text()).toContain('Cette réponse est requise.');

        button('Ajouter un billet Adulte').click();
        submit();

        await vi.waitFor(() => expect(document.activeElement).toBe(field('Nom du contact')));
        expect(sell).not.toHaveBeenCalled();
    });

    it('starts with a type that the trip allows, and only warns outside its constraints', async () => {
        await openDialog({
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

        await vi.waitFor(() => expect(sell).toHaveBeenCalled());
        expect(sell.mock.calls[0]).toMatchObject([{ ticketQuantities: { adult: 1, child: 1 } }]);
    });

    it.each([
        { label: 'Nom du contact', typed: ' ', asks: false },
        { label: 'Nom du contact', typed: 'Julie', asks: true },
        { label: 'Allergies ?', typed: ' ', asks: false },
        { label: 'Allergies ?', typed: 'Noix', asks: true },
    ])('asks before it closes only when it would lose something: « $typed » in « $label »', async ({ label, typed, asks }) => {
        await openDialog();
        await type(label, typed);

        pressEscape();
        await flushPromises();

        expect(question() !== null).toBe(asks);
    });

    it('opens again without the answers of the last guest', async () => {
        const wrapper = await openDialog();
        await type('Allergies ?', 'Noix');
        await wrapper.setProps({ open: false });
        await wrapper.setProps({ open: true });
        await flushPromises();

        expect(field('Allergies ?').value).toBe('');
    });

    it('sends one booking for a double tap', async () => {
        await openDialog();
        await type('Nom du contact', ' Sam ');
        await type('Allergies ?', 'Non');

        submit();
        // `QForm` drops the first of two submits in the same tick: let it pass the first one on.
        await flushPromises();
        submit();
        await vi.waitFor(() => expect(sell).toHaveBeenCalled());

        // The answer to a later submit shows that the second tap was handled too.
        await type('Nom du contact', '');
        submit();
        await vi.waitFor(() => expect(text()).toContain('Le nom du contact est requis.'));

        expect(sell.mock.calls).toEqual([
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

    describe('while the device saves the sale', () => {
        async function sellSlowly() {
            let answer!: (isSaved: boolean) => void;
            sell.mockReturnValue(new Promise((resolve) => (answer = resolve)));
            const wrapper = await openDialog({ 'onUpdate:open': (open: boolean) => wrapper.setProps({ open }) });
            await type('Nom du contact', 'Sam');
            await type('Allergies ?', 'Non');
            field('Allergies ?').focus();
            submit();
            await vi.waitFor(() => expect(sell).toHaveBeenCalledOnce());
            await flushPromises();

            return {
                wrapper,
                answer: async (isSaved: boolean) => {
                    answer(isSaved);
                    await flushPromises();
                },
            };
        }

        it('stays open, whatever is pressed, then closes without a question', async () => {
            const { wrapper, answer } = await sellSlowly();

            pressEscape();
            namedButton('Annuler').click();
            namedButton('Enregistrer').click();
            submit();
            await flushPromises();
            expect(question()).toBeNull();
            expect(wrapper.props('open')).toBe(true);
            expect(sell).toHaveBeenCalledOnce();

            // The sale takes the last seats: it does not count against itself.
            await wrapper.setProps({ seats: seatsTaken(10) });
            expect(text()).not.toContain("Il n'y a pas assez de places libres");

            await answer(true);
            expect(wrapper.props('open')).toBe(false);
            expect(question()).toBeNull();
        });

        it('keeps everything to send again when the device refuses it', async () => {
            const { wrapper, answer } = await sellSlowly();
            await answer(false);

            expect(wrapper.props('open')).toBe(true);
            expect([field('Nom du contact').value, field('Allergies ?').value]).toEqual(['Sam', 'Non']);
            expect(document.activeElement).toBe(field('Allergies ?'));
            await wrapper.setProps({ seats: seatsTaken(10) });
            expect(text()).toContain("Il n'y a pas assez de places libres");
            await wrapper.setProps({ seats: seatsTaken(2) });

            sell.mockResolvedValue(true);
            submit();
            await vi.waitFor(() => expect(wrapper.props('open')).toBe(false));
            expect(sell.mock.calls[1]).toEqual(sell.mock.calls[0]);
        });
    });

    it('refuses to send a quantity that is not a whole number, counts it for nothing, and goes to its field', async () => {
        await openDialog({ bookingQuestions: [] });
        await type('Nom du contact', 'Sam');
        await type('Quantité, Enfant', '1');
        await type('Quantité, Adulte', '2,5');

        expect(total()).toBe('Total à encaisser : 25,00 $');
        submit();
        await vi.waitFor(() => expect(document.activeElement).toBe(field('Quantité, Adulte')));
        expect(field('Quantité, Adulte').value).toBe('2,5');
        expect(text()).toContain('Entrez un nombre entier, 0 ou plus.');

        await type('Quantité, Adulte', '');
        submit();
        await vi.waitFor(() => expect(sell).toHaveBeenCalled());
        expect(sell.mock.calls).toMatchObject([[{ ticketQuantities: { adult: 0, child: 1 } }]]);
    });

    it('refuses to send when another device takes the seats, and keeps what was typed', async () => {
        const wrapper = await openDialog();
        await type('Nom du contact', 'Sam');
        await type('Allergies ?', 'Non');
        await type('Quantité, Adulte', '3');

        await wrapper.setProps({ seats: seatsTaken(8), bookingQuestions: ['Allergies ?'] });

        expect(text()).toContain("Il n'y a pas assez de places libres pour les billets choisis.");
        expect(field('Quantité, Adulte').value).toBe('3');
        expect(field('Allergies ?').value).toBe('Non');

        expect(document.activeElement).not.toBe(field('Quantité, Adulte'));
        submit();
        await vi.waitFor(() => expect(document.activeElement).toBe(field('Quantité, Adulte')));
        expect(sell).not.toHaveBeenCalled();

        await wrapper.setProps({ seats: seatsTaken(7) });
        submit();
        await vi.waitFor(() => expect(sell.mock.calls).toHaveLength(1));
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
        expect(sell).not.toHaveBeenCalled();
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

    it('gives no total for more tickets than the trip has seats, and gives it again once corrected', async () => {
        await openDialog();
        await type('Quantité, Adulte', '99999999999999999999');
        expect(total()).toBe('Total à encaisser : —');

        await type('Quantité, Adulte', '8');
        expect(total()).toBe('Total à encaisser : 200,00 $');
    });

    it('gives no total once the trip takes no more guests: nobody knows its free seats', async () => {
        const wrapper = await openDialog();
        await wrapper.setProps({ unavailableReason: 'Cette sortie est partie.', seats: null });
        expect(total()).toBe('Total à encaisser : —');

        await type('Quantité, Adulte', '99999999999999999999');
        expect(total()).toBe('Total à encaisser : —');

        await wrapper.setProps({ unavailableReason: '', seats: seatsTaken(2) });
        await type('Quantité, Adulte', '2');
        expect(total()).toBe('Total à encaisser : 50,00 $');
    });

    it('keeps the total of a trip whose capacity is unknown: everyone fits', async () => {
        await openDialog({ seats: cardSeats({ capacity: null, passengers: [] }).seats });

        await type('Quantité, Adulte', '40');

        expect(total()).toBe('Total à encaisser : 1 000,00 $');
    });

    it.each([
        ['today', '', 'Enregistrer et embarquer', 'Enregistrer'],
        ['another day', "Cette sortie n'est pas aujourd'hui.", 'Enregistrer', 'Enregistrer et embarquer'],
    ])('has a main action for a trip of %s, and the other one sends what it says', async (_day, otherDayNotice, main, other) => {
        await openDialog({ otherDayNotice });
        expect(actions()).toEqual([
            { label: other, isMain: false },
            { label: main, isMain: true },
        ]);

        namedButton(other).click();
        await vi.waitFor(() => expect(text()).toContain('Le nom du contact est requis.'));
        expect(text()).toContain('Cette réponse est requise.');
        expect(sell).not.toHaveBeenCalled();

        await type('Nom du contact', 'Sam');
        await type('Allergies ?', 'Non');
        namedButton(other).click();
        submit();
        await vi.waitFor(() => expect(sell).toHaveBeenCalled());
        await flushPromises();

        expect(sell.mock.calls).toHaveLength(1);
        expect(sell.mock.calls[0]).toMatchObject([{ boards: other === 'Enregistrer et embarquer' }]);
    });

    describe('with guests that the program knows', () => {
        const guest = (id: string, changes: Partial<GuestSuggestion>): GuestSuggestion => ({
            id,
            name: 'Sam Roy',
            email: null,
            phone: null,
            country: null,
            departures: [],
            presence: '',
            ...changes,
        });
        const guests = [
            guest('1', {
                email: 'sam@example.com',
                phone: '+33612345678',
                country: 'FR',
                presence: 'Dernière visite : 12 août 2026',
            }),
            guest('2', { phone: '5145550100' }),
        ];
        const suggestGuests = (searchText: string) => (searchText.startsWith('Sa') ? guests : []);

        const name = () => field('Nom du contact');
        const options = () => [...dialog().querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
        const active = () => document.getElementById(name().getAttribute('aria-activedescendant') ?? '');
        const contact = () => [
            ...[name(), field(fr.publicBooking.contactEmailOptional), field(fr.publicBooking.contactPhoneOptional)].map(({ value }) => value),
            dialog().querySelector('.q-select .q-field__native')?.textContent,
        ];

        /** Whether the browser still does what the key does by itself, such as Enter that sends the form. */
        async function press(key: string): Promise<boolean> {
            const isLeftAlone = name().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
            await flushPromises();
            return isLeftAlone;
        }

        async function openWithGuests() {
            const wrapper = await openDialog({ suggestGuests });
            name().focus();
            return wrapper;
        }

        it('fills the contact with the one chosen, then only with the next one, and nothing else', async () => {
            await openWithGuests();
            await type('Allergies ?', 'Noix');
            button('Ajouter un billet Enfant').click();
            await type('Nom du contact', 'Sa');

            expect(options().map((option) => option.textContent)).toEqual([
                'Sam Roysam@example.com · +33612345678Dernière visite : 12 août 2026',
                'Sam Roy5145550100',
            ]);

            options()[0]!.click();
            await flushPromises();
            expect(contact()).toEqual(['Sam Roy', 'sam@example.com', '+33612345678', 'France']);
            expect(options()).toEqual([]);

            await type('Nom du contact', 'Sam');
            options()[1]!.click();
            await flushPromises();
            expect(contact()).toEqual(['Sam Roy', '', '5145550100', 'Canada']);

            expect(field('Allergies ?').value).toBe('Noix');
            expect(field('Quantité, Adulte').value).toBe('1');
            expect(field('Quantité, Enfant').value).toBe('1');
        });

        it('takes back what the chosen guest filled when another name is typed, but not what staff changed', async () => {
            await openWithGuests();
            await type('Nom du contact', 'Sa');
            options()[0]!.click();
            await flushPromises();

            await type('Nom du contact', 'Sam Ro');
            expect(contact()).toEqual(['Sam Ro', 'sam@example.com', '+33612345678', 'France']);

            await type(fr.publicBooking.contactPhoneOptional, '4185550177');
            await type('Nom du contact', 'L');
            expect(contact()).toEqual(['L', '', '4185550177', 'Canada']);
        });

        it('works with the keyboard, from the text through the guests and back', async () => {
            await openWithGuests();
            await type('Nom du contact', 'Sa');
            expect(name().getAttribute('aria-expanded')).toBe('true');
            expect(active()).toBeNull();

            await press('ArrowDown');
            expect(active()).toBe(options()[0]);
            await press('ArrowUp');
            expect(active()).toBeNull();
            await press('ArrowUp');
            expect(active()).toBe(options()[1]);

            expect(await press('Enter')).toBe(false);
            expect(contact()).toEqual(['Sam Roy', '', '5145550100', 'Canada']);
            expect(name().getAttribute('aria-expanded')).toBe('false');
            expect(document.activeElement).toBe(name());
        });

        it('leaves Enter and the text alone when no guest is chosen, and closes when the focus leaves', async () => {
            await openWithGuests();
            await type('Nom du contact', 'Sa');

            expect(await press('Enter')).toBe(true);
            expect(name().value).toBe('Sa');

            field(fr.publicBooking.contactEmailOptional).focus();
            await vi.waitFor(() => expect(options()).toEqual([]));
            expect(contact()).toEqual(['Sa', '', '', 'Canada']);
        });

        it('closes the list on Escape, and the dialog only after that', async () => {
            await openWithGuests();
            await type('Nom du contact', 'Sa');

            pressEscape();
            await flushPromises();
            expect(options()).toEqual([]);
            expect(question()).toBeNull();

            pressEscape();
            await flushPromises();
            expect(question()).not.toBeNull();
        });
    });
});
