import { enableAutoUnmount, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppTicketTypeUpsertModal from '../../components/organisms/AppTicketTypeUpsertModal.vue';
import { quasarOptions } from '../../quasar.options';
import en from '../../utilities/locales/en';
import fr from '../../utilities/locales/fr';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

type Row = { id: string; title: string; price_cents: number | null };

const storedTicketType = (price_cents: number | null) => ({
    id: 'adult',
    program_id: 'program-1',
    title: 'Adulte',
    price_cents,
    is_pay_what_you_can: false,
    min_per_purchase: 0,
    max_per_purchase: null,
    depends_on_ticket_type_id: null,
    max_per_reference_ticket: null,
});

async function openModal({
    editing,
    limits = {},
    locale = 'fr',
}: { editing?: number | null; limits?: object; locale?: 'fr' | 'en' } = {}) {
    const row = editing === undefined ? null : { ...storedTicketType(editing), ...limits };
    const ticketTypes = localCollection(row ? [row] : []);
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections: { ticket_types: shallowRef(ticketTypes) },
    };
    const modal = ref<{ openCreateModal: () => void; openEditModal: (row: unknown) => void } | null>(null);
    mount(defineComponent({ setup: () => () => h(AppTicketTypeUpsertModal, { ref: modal }) }), {
        attachTo: document.body,
        global: {
            plugins: [
                [Quasar, quasarOptions],
                createI18n({ legacy: false, locale, messages: { fr, en } }),
            ],
        },
    });
    if (row) {
        modal.value?.openEditModal(row);
    } else {
        modal.value?.openCreateModal();
    }
    await settleDialogs();

    return Object.assign(
        () => (ticketTypes.toArray as unknown as Row[]).map(({ title, price_cents }) => ({ title, price_cents })),
        { rows: () => ticketTypes.toArray as unknown as object[] },
    );
}

const field = (label: RegExp) =>
    [...document.querySelectorAll<HTMLInputElement>('.q-dialog input')].find((input) =>
        label.test(input.getAttribute('aria-label') ?? ''),
    )!;
const price = () => field(/^(Prix|Price)$/);
const errorOf = (input: HTMLInputElement) => input.closest('.q-field')?.querySelector('[role="alert"]')?.textContent;

async function type(input: HTMLInputElement, value: string): Promise<void> {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settleDialogs();
}

async function leave(input: HTMLInputElement): Promise<void> {
    input.blur();
    await settleDialogs();
}

async function click(name: string): Promise<void> {
    button(name).click();
    await settleDialogs();
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

it.each([
    ['12,50', 1250],
    ['12.50', 1250],
    ['12', 1200],
    ['0', 0],
    ['', null],
])('sells a new ticket type typed at « %s » for %s cents', async (typed, price_cents) => {
    const saved = await openModal();
    await type(field(/^Titre$/), 'Enfant');
    await type(price(), typed);
    await click(fr.ticketTypesList.create);

    expect(saved()).toEqual([{ title: 'Enfant', price_cents }]);
});

it.each([
    { locale: 'fr', cents: 1250, shown: '12,50' },
    { locale: 'en', cents: 1250, shown: '12.50' },
    { locale: 'fr', cents: 0, shown: '0,00' },
    { locale: 'fr', cents: null, shown: '' },
] as const)('shows $cents cents as « $shown » in $locale', async ({ locale, cents, shown }) => {
    await openModal({ editing: cents, locale });

    expect(price().value).toBe(shown);
    expect(price().closest('.q-field')?.textContent).toContain('$');
    expect(price().getAttribute('inputmode')).toBe('decimal');

    pressEscape();
    await settleDialogs();
    expect(question()).toBeNull();
    expect(document.querySelector('.q-dialog')).toBeNull();
});

it('keeps the price of a ticket type saved with another change', async () => {
    const saved = await openModal({ editing: 1999 });
    await type(field(/^Titre$/), 'Aîné');
    await click(fr.ticketTypesList.save);

    expect(saved()).toEqual([{ title: 'Aîné', price_cents: 1999 }]);
});

it.each([
    { label: /^Prix$/, typed: '25', asks: false },
    { label: /^Prix$/, typed: '25.00', asks: false },
    { label: /^Prix$/, typed: '', asks: true },
    { label: /^Prix$/, typed: 'gratuit', asks: true },
    { label: /^Minimum par achat$/, typed: '', asks: false },
    { label: /^Minimum par achat$/, typed: '1', asks: true },
])('asks before it closes only when saving would change the ticket type, or refuse: %o', async ({ label, typed, asks }) => {
    await openModal({ editing: 2500 });
    await type(field(label), typed);

    pressEscape();
    await settleDialogs();

    expect(question() !== null).toBe(asks);
});

it('does not lose a price that nobody can read on a ticket type without one', async () => {
    await openModal({ editing: null });
    await type(price(), 'gratuit');

    pressEscape();
    await settleDialogs();

    expect(question()).not.toBeNull();
});

it('keeps the error of a refused form whose price is typed another way', async () => {
    await openModal({ editing: 2500 });
    await type(price(), '25');
    await type(field(/^Titre$/), '');

    await click(fr.ticketTypesList.save);

    expect(errorOf(field(/^Titre$/))).toBe(fr.ticketTypesList.validationTitleRequired);
});

describe('while the price is typed', () => {
    it.each(['12,', '12.5', '1 2'])('leaves « %s » as it is', async (typed) => {
        await openModal({ editing: 2500 });
        await type(price(), typed);

        expect(price().value).toBe(typed);
    });
});

it.each(['abc', '-5', '12,505', '1,250.00'])('refuses « %s » with an error at the field', async (typed) => {
    const saved = await openModal({ editing: 2500 });
    await type(price(), typed);
    await leave(price());

    expect(price().value).toBe(typed);
    expect(errorOf(price())).toBe('Entrez un prix en dollars, avec deux décimales au plus (ex. 12,50).');

    await click(fr.ticketTypesList.save);
    expect(saved()).toEqual([{ title: 'Adulte', price_cents: 2500 }]);
});

it('refuses a price above the maximum, unless the ticket type already has it', async () => {
    const saved = await openModal({ editing: 12_345_678 });
    await type(price(), '123456,79');
    await click(fr.ticketTypesList.save);
    expect(errorOf(price())).toBe('Prix trop élevé : 99\u00a0999,99\u00a0$ au maximum.');

    await type(price(), '123456,78');
    await type(field(/^Titre$/), 'Aîné');
    await click(fr.ticketTypesList.save);
    expect(saved()).toEqual([{ title: 'Aîné', price_cents: 12_345_678 }]);
});

describe('limits per purchase', () => {
    const minimum = () => field(/^Minimum par achat/);
    const maximum = () => field(/^Maximum par achat/);

    it.each(['2,5', '2.5', '-1'])('refuses a maximum of « %s », and keeps it to be corrected', async (typed) => {
        const { rows } = await openModal({ editing: 2500 });
        await type(maximum(), typed);
        await click(fr.ticketTypesList.save);

        expect(maximum().value).toBe(typed);
        expect(errorOf(maximum())).toBe('Entrez un nombre entier, 0 ou plus.');
        expect(rows()).toMatchObject([storedTicketType(2500)]);

        await type(maximum(), '3');
        await click(fr.ticketTypesList.save);
        expect(rows()).toMatchObject([{ max_per_purchase: 3 }]);
    });

    it('keeps numbers older than the limit while another field changes', async () => {
        const limits = { min_per_purchase: 20_000, max_per_purchase: 30_000 };
        const { rows } = await openModal({ editing: 2500, limits });
        await type(field(/^Titre$/), 'Aîné');
        await click(fr.ticketTypesList.save);

        expect(rows()).toMatchObject([{ title: 'Aîné', ...limits }]);
    });

    it('has no maximum once it is erased', async () => {
        const { rows } = await openModal({ editing: 2500, limits: { max_per_purchase: 4 } });
        await type(maximum(), '');
        await click(fr.ticketTypesList.save);

        expect(rows()).toMatchObject([{ max_per_purchase: null }]);
    });

    it('goes to the maximum when the new minimum is above it', async () => {
        const { rows } = await openModal({ editing: 2500, limits: { max_per_purchase: 4 } });
        await type(minimum(), '5');
        await click(fr.ticketTypesList.save);

        expect(errorOf(maximum())).toBe(fr.ticketTypesList.validationMaxGteMin);
        expect(document.activeElement).toBe(maximum());
        expect(rows()).toMatchObject([{ min_per_purchase: 0, max_per_purchase: 4 }]);
    });
});

it('says that the ticket type it depends on is gone, and saves nothing until both fields of this link are empty', async () => {
    const dependency = { depends_on_ticket_type_id: 'deleted', max_per_reference_ticket: 2 };
    const { rows } = await openModal({ editing: 2500, limits: dependency });
    const reference = field(/^Dépend du type/);
    expect(reference.value).toBe(fr.programsControl.ticketTypeNotFound);
    expect(reference.closest('.q-field')!.textContent).not.toContain('deleted');

    await type(field(/^Titre$/), 'Aîné');
    await click(fr.ticketTypesList.save);
    expect(errorOf(reference)).toBe(fr.common.choiceGone);
    expect(document.activeElement).toBe(reference);
    expect(rows()).toMatchObject([{ title: 'Adulte', ...dependency }]);

    // The server refuses one without the other.
    reference.closest('.q-field')!.querySelector<HTMLElement>('.q-field__focusable-action')!.click();
    await settleDialogs();
    await click(fr.ticketTypesList.save);
    expect(errorOf(reference)).toBe(fr.ticketTypesList.validationDependencyPairRequired);
    expect(rows()).toMatchObject([{ title: 'Adulte', ...dependency }]);

    await type(field(/^Max par billet de référence/), '');
    await click(fr.ticketTypesList.save);
    expect(rows()).toMatchObject([{ title: 'Aîné', depends_on_ticket_type_id: null, max_per_reference_ticket: null }]);
});
