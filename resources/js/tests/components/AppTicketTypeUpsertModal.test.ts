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

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));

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

async function openModal({ editing, locale = 'fr' }: { editing?: number | null; locale?: 'fr' | 'en' } = {}) {
    const row = editing === undefined ? null : storedTicketType(editing);
    const ticketTypes = localCollection(row ? [row] : []);
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        refreshOutboxSnapshot: vi.fn(),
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

    return () => (ticketTypes.toArray as unknown as Row[]).map(({ title, price_cents }) => ({ title, price_cents }));
}

const field = (label: RegExp) =>
    [...document.querySelectorAll<HTMLInputElement>('.q-dialog input')].find((input) =>
        label.test(input.getAttribute('aria-label') ?? ''),
    )!;
const price = () => field(/^(Prix|Price)$/);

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
    document.body.innerHTML = '';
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
    expect(price().closest('.q-field')?.querySelector('[role="alert"]')?.textContent).toBe(
        'Entrez un prix en dollars, avec deux décimales au plus (ex. 12,50).',
    );
    expect(button(fr.ticketTypesList.save).disabled).toBe(true);

    document.querySelector('.q-dialog form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settleDialogs();
    expect(saved()).toEqual([{ title: 'Adulte', price_cents: 2500 }]);
});
