import { enableAutoUnmount, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import AppMultiSelect from '../../components/molecules/AppMultiSelect.vue';
import AppProductSelectField from '../../components/organisms/AppProductSelectField.vue';
import AppTemplateDayEditPage from '../../pages/AppTemplateDayEditPage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, question, settleDialogs } from '../mocks/dialogs';
import { loadingCollection, localCollection } from '../mocks/local-collection';
import { powerSyncContext } from '../mocks/powersync-context';

const context = vi.hoisted(() => ({ collections: {} }) as Record<string, unknown>);

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(context) }));

enableAutoUnmount(afterEach);

const program_id = 'program-1';
const RABASKA = { id: 'rabaska', program_id, name: 'Rabaska', capacity: 10, boat_type_id: 'canoe', water_route_id: 'loop' };
const SUNSET = { id: 'sunset', program_id, name: 'Coucher de soleil', capacity: 6, boat_type_id: null, water_route_id: null };
const TICKET_SETUP = JSON.stringify({
    policy: 'custom',
    allowed_ticket_type_ids: ['adult'],
    min_per_booking: 2,
    max_per_booking: null,
    notes: null,
});
const SLOT = {
    id: 'slot-1',
    template_day_id: 'day-1',
    product_id: 'rabaska' as string | null,
    sort_order: 0,
    departure_time: '10:00:00',
    // From when the product was chosen: it has more seats since.
    capacity: 8,
    boat_type_id: 'canoe',
    water_route_id: 'loop',
    ticket_setup: TICKET_SETUP,
    internal_notes: null as string | null,
};

async function mountPage({ slot = {}, products = [RABASKA, SUNSET], minutes = 45, blockHeight = 60 }: {
    slot?: Partial<typeof SLOT>;
    products?: (typeof RABASKA | typeof SUNSET)[];
    /** Of the route. */
    minutes?: number | null;
    /** Of a slot in the calendar, in pixels. */
    blockHeight?: number;
}) {
    const slots = localCollection([{ ...SLOT, ...slot }]);
    const templateDays = localCollection([{ id: 'day-1', program_id, name: 'Semaine' }]);
    Object.assign(context, {
        activeProgramIdRef: ref(program_id),
    });
    // The slots model keeps the collections object that it gets first.
    Object.assign(context.collections as object, {
        products: shallowRef(localCollection(products)),
        boat_types: shallowRef(localCollection([{ id: 'canoe', program_id, name: 'Canot' }])),
        water_routes: shallowRef(localCollection([{ id: 'loop', program_id, name: 'Boucle', duration_minutes: minutes }])),
        ticket_types: shallowRef(localCollection([{ id: 'adult', program_id, title: 'Adulte' }])),
        template_days: shallowRef(templateDays),
        template_day_slots: shallowRef(slots),
    });
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/:programId/:templateDayId', component: AppTemplateDayEditPage },
            { path: '/days/:programId', name: 'template-days.list', component: { render: () => null } },
            { path: '/all/products/:programId', name: 'products.list', component: { render: () => null } },
        ],
    });
    await router.push('/program-1/day-1');
    const page = mount(RouterView, {
        attachTo: document.body,
        global: {
            plugins: [
                [Quasar, quasarOptions],
                router,
                createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
            ],
            stubs: {
                AppEntityEditPageLayout: { template: '<div><slot /></div>' },
                AppDayCalendar: {
                    template: `<div data-testid="slots"><slot name="day-body" :scope="{
                        timestamp: { date: '2000-01-01' }, timeStartPos: () => 0, timeDurationHeight: () => ${blockHeight} }" />
                        <button data-testid="add" @click="$emit('click-time', { time: '14:00' })" /></div>`,
                },
            },
        },
    });
    await settleDialogs();

    return {
        page,
        slots,
        savedName: () => templateDays.get('day-1')?.name,
        slotButton: () => page.get<HTMLElement>('[data-testid="slots"] .q-btn'),
        async open(selector: string) {
            page.get<HTMLElement>(`[data-testid="slots"] ${selector}`).element.click();
            await settleDialogs();
        },
        async choose(productId: string | null) {
            page.getComponent(AppProductSelectField).vm.$emit('update:modelValue', productId);
            await settleDialogs();
        },
        async chooseTicketTypes(ids: string[]) {
            page.getComponent(AppMultiSelect).vm.$emit('update:modelValue', ids);
            await settleDialogs();
        },
        dialogText: () => document.querySelector('.q-dialog')?.textContent ?? '',
    };
}

type Page = Awaited<ReturnType<typeof mountPage>>;

async function click(label: string): Promise<void> {
    button(label).click();
    await settleDialogs();
}

const field = (label: string) =>
    document.querySelector<HTMLInputElement>(`.q-dialog :is(input, textarea)[aria-label="${label}"]`)!;

async function type(label: string, value: string): Promise<void> {
    field(label).value = value;
    field(label).dispatchEvent(new Event('input'));
    await settleDialogs();
}

async function chooseCustomTickets(): Promise<void> {
    [...document.querySelectorAll<HTMLElement>('.q-dialog .q-radio')]
        .find((radio) => radio.textContent?.trim() === fr.templateDaysList.ticketPolicyCustom)!
        .click();
    await settleDialogs();
}

/** The message next to each refused field of the slot, by the name of the field. */
const slotErrors = () =>
    Object.fromEntries(
        [...document.querySelectorAll('.q-dialog [aria-invalid="true"]')].map((input) => [
            input.getAttribute('aria-label'),
            input.closest('.q-field')?.querySelector('[role="alert"]')?.textContent,
        ]),
    );

const text = (element: { text: () => string }) => element.text().replace(/\s/g, ' ');

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:50:00Z') });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the slots of a template day', () => {
    it('show their product as it is now', async () => {
        const { slotButton } = await mountPage({});

        expect(text(slotButton())).toBe('10 h 00 · Rabaska · Capacité : 10 · Canot · Boucle');
    });

    it.each([
        ['boat_types', '10 h 00 · Rabaska · Capacité : 10 · Boucle'],
        ['water_routes', '10 h 00 · Rabaska · Capacité : 10 · Canot'],
    ] as const)('show the rest when %s could not load', async (name, shown) => {
        const { slotButton } = await mountPage({});
        const { collection, fail } = loadingCollection([]);
        fail();
        (context.collections as Record<string, { value: unknown }>)[name]!.value = collection;
        const { failedLists } = powerSyncContext(context);
        failedLists.value = new Set([name]);
        await settleDialogs();
        failedLists.value = new Set();

        expect(text(slotButton())).toBe(shown);
    });

    it.each([null, 'deleted-product'])('say when they have no product (%s), with what they had', async (product_id) => {
        const { slotButton } = await mountPage({ slot: { product_id } });

        expect(text(slotButton())).toContain('10 h 00warning · Produit à choisir · Capacité : 8 · Canot · Boucle');
        expect(slotButton().find('.q-icon').text()).toBe('warning');
    });

    it.each([
        { minutes: 60, end: '' },
        { minutes: 90, end: "jusqu'au lendemain 00 h 30 · " },
        { minutes: 39 * 60, end: "jusqu'à 14 h 00, 2 jours plus tard · " },
    ])('say when they end on a later day: $minutes minutes from 23:00', async ({ minutes, end }) => {
        const { slotButton } = await mountPage({ slot: { departure_time: '23:00:00' }, minutes });

        expect(text(slotButton())).toBe(`23 h 00 · ${end}Rabaska · Capacité : 10 · Canot · Boucle`);
    });

    it.each([
        { minutes: 60, shown: '23 h 30 – 00 h 30 · Rabaska', name: "23 h 30 · jusqu'au lendemain 00 h 30 · Rabaska" },
        { minutes: 39 * 60, shown: '23 h 30 – 14 h 30 +2 · Rabaska', name: "23 h 30 · jusqu'à 14 h 30, 2 jours plus tard · Rabaska" },
        { minutes: 30, shown: '23 h 30 · Rabaska', name: undefined },
    ])('fit their end on a single line: $minutes minutes from 23:30', async ({ minutes, shown, name }) => {
        const { slotButton } = await mountPage({ slot: { departure_time: '23:30:00' }, minutes, blockHeight: 24 });

        expect(text(slotButton())).toBe(`${shown} · Capacité : 10 · Canot · Boucle`);
        expect(slotButton().attributes('aria-label')?.replace(/\s/g, ' ')).toBe(
            name && `${name} · Capacité : 10 · Canot · Boucle`,
        );
    });

    it('keep their warning after the whole range, and never cut it with « … » on a single line', async () => {
        const { slotButton } = await mountPage({ slot: { departure_time: '23:30:00', product_id: null }, minutes: 60, blockHeight: 24 });

        expect(text(slotButton())).toContain('23 h 30 – 00 h 30warning · Produit à choisir');
        expect(slotButton().find('.ellipsis, [class*="line-clamp"]').exists()).toBe(false);
    });

    it.each([
        { blockHeight: 44, lines: '2' },
        { blockHeight: 88, lines: '5' },
    ])('cut a long title after $lines whole lines on $blockHeight px', async ({ blockHeight, lines }) => {
        const { slotButton } = await mountPage({ slot: { departure_time: '23:00:00' }, minutes: 90, blockHeight });

        expect((slotButton().element as HTMLElement).style.getPropertyValue('--lines')).toBe(lines);
        expect(slotButton().find('.line-clamp-\\(--lines\\)').exists()).toBe(true);
    });

    it('do not make up an end when the duration of their route is unknown', async () => {
        const { slotButton } = await mountPage({ slot: { departure_time: '23:45:00' }, minutes: null });

        expect(text(slotButton())).toBe('23 h 45 · Rabaska · Capacité : 10 · Canot · Boucle');
    });
});

describe('the form of a slot', () => {
    it('says when the slot ends on a later day, and follows its time and its product', async () => {
        const { open, choose, dialogText } = await mountPage({ slot: { departure_time: '23:30:00' }, minutes: 60 });
        const shown = () => dialogText().replace(/\s/g, ' ');
        await open('.q-btn');
        expect(shown()).toContain('Fin le lendemain à 00 h 30.');

        await type(fr.templateDaysList.departureTime, '23:45');
        expect(shown()).toContain('Fin le lendemain à 00 h 45.');

        await type(fr.templateDaysList.departureTime, '10:00');
        expect(shown()).not.toContain('Fin le lendemain');

        await type(fr.templateDaysList.departureTime, '23:45');
        await choose('sunset');
        expect(shown()).not.toContain('Fin le lendemain');
    });

    it('creates a slot with its product, and a copy of its details for older apps', async () => {
        const { slots, open, choose, dialogText } = await mountPage({});
        await open('[data-testid="add"]');
        await choose('rabaska');
        expect(dialogText()).toContain('Capacité : 10 · Canot · Boucle');

        await click(fr.templateDaysList.addSlot);

        expect(slots.toArray.find(({ id }) => id !== 'slot-1')).toMatchObject({
            departure_time: '14:00:00',
            product_id: 'rabaska',
            capacity: 10,
            boat_type_id: 'canoe',
            water_route_id: 'loop',
        });
    });

    it.each([fr.templateDaysList.addSlot, fr.templateDaysList.addSlotAndAnother])('shows every error of a new slot at once, and goes to the first: %s', async (label) => {
        const { slots, open } = await mountPage({});
        await open('[data-testid="add"]');
        await type(fr.templateDaysList.departureTime, '');
        await chooseCustomTickets();
        await type(fr.templateDaysList.minPerBooking, '0');

        await click(label);

        expect(slotErrors()).toEqual({
            [fr.templateDaysList.departureTime]: "L'heure de départ est obligatoire.",
            [fr.templateDaysList.product]: 'Le produit est obligatoire.',
            [fr.templateDaysList.allowedTicketTypes]: 'Sélectionnez au moins un type de billet.',
            [fr.templateDaysList.minPerBooking]: "Entrez un nombre entier d'au moins 1.",
        });
        expect(document.activeElement).toBe(field(fr.templateDaysList.departureTime));
        expect(slots.size).toBe(1);
    });

    it('shows every error of a slot that exists, and goes to the first', async () => {
        const { slots, open } = await mountPage({ slot: { product_id: 'deleted-product' } });
        await open('.q-btn');
        await type(fr.templateDaysList.departureTime, '');
        await type(fr.templateDaysList.minPerBooking, '0');

        await click(fr.templateDaysList.saveSlot);

        expect(slotErrors()).toEqual({
            [fr.templateDaysList.departureTime]: "L'heure de départ est obligatoire.",
            [fr.templateDaysList.product]: 'Le produit est obligatoire.',
            [fr.templateDaysList.minPerBooking]: "Entrez un nombre entier d'au moins 1.",
        });
        expect(document.activeElement).toBe(field(fr.templateDaysList.departureTime));
        expect(slots.get('slot-1')).toMatchObject({ product_id: 'deleted-product', ticket_setup: TICKET_SETUP });
    });

    it('starts another slot without an error once the first is corrected', async () => {
        const { slots, open, choose } = await mountPage({});
        await open('[data-testid="add"]');
        await type(fr.templateDaysList.departureTime, '');
        await click(fr.templateDaysList.addSlotAndAnother);
        await type(fr.templateDaysList.departureTime, '15:00');
        await choose('rabaska');

        await click(fr.templateDaysList.addSlotAndAnother);

        expect(slots.toArray.find(({ id }) => id !== 'slot-1')).toMatchObject({ departure_time: '15:00:00' });
        expect(field(fr.templateDaysList.departureTime).value).toBe('');
        expect(slotErrors()).toEqual({});
        expect(document.activeElement).toBe(field(fr.templateDaysList.departureTime));
    });

    it('changes the product without touching the ticket setup', async () => {
        const { slots, open, choose } = await mountPage({});
        await open('.q-btn');
        await choose('sunset');

        await click(fr.templateDaysList.saveSlot);

        expect(slots.get('slot-1')).toMatchObject({
            ...SLOT,
            product_id: 'sunset',
            capacity: 6,
            boat_type_id: null,
            water_route_id: null,
        });
    });

    it('leaves the copied details alone while the product stays: the server would look for another product', async () => {
        const { slots, open } = await mountPage({});
        await open('.q-btn');

        await click(fr.templateDaysList.saveSlot);

        expect(slots.get('slot-1')).toMatchObject(SLOT);
    });

    it('refuses a limit per booking that is too large, unless the slot already has it', async () => {
        const ticket_setup = JSON.stringify({ ...JSON.parse(TICKET_SETUP), max_per_booking: 20_000 });
        const { slots, open, choose } = await mountPage({ slot: { ticket_setup } });
        await open('.q-btn');
        await choose('sunset');
        await type(fr.templateDaysList.maxPerBooking, '20001');
        await click(fr.templateDaysList.saveSlot);
        expect(document.querySelector('.q-dialog')?.textContent).toContain('Trop grand : 9999 au maximum.');
        expect(slots.get('slot-1')).toMatchObject({ product_id: 'rabaska', ticket_setup });

        await type(fr.templateDaysList.maxPerBooking, '20000');
        await click(fr.templateDaysList.saveSlot);
        expect(slots.get('slot-1')).toMatchObject({ product_id: 'sunset', ticket_setup });
    });

    it.each([fr.templateDaysList.addSlot, fr.templateDaysList.addSlotAndAnother])('keeps notes that are too long on screen, and says the limit until they are shorter: %s', async (label) => {
        const { slots, open, choose, dialogText } = await mountPage({});
        await open('[data-testid="add"]');
        await choose('rabaska');
        await type(fr.templateDaysList.internalNotes, 'é'.repeat(2001));
        expect(slotErrors()).toEqual({ [fr.templateDaysList.internalNotes]: 'Trop long : 2000 caractères au maximum.' });
        expect(dialogText()).toContain('2001 / 2000');

        await click(label);
        expect(field(fr.templateDaysList.internalNotes).value).toBe('é'.repeat(2001));
        expect(document.activeElement).toBe(field(fr.templateDaysList.internalNotes));
        expect(slots.size).toBe(1);

        await type(fr.templateDaysList.internalNotes, '⛵'.repeat(2000));
        await click(label);
        expect(slots.toArray.find(({ id }) => id !== 'slot-1')).toMatchObject({ internal_notes: '⛵'.repeat(2000) });
    });

    it('saves the other fields of a slot whose notes are already too long, but not longer notes', async () => {
        const internal_notes = 'é'.repeat(2100);
        const { slots, open, choose } = await mountPage({ slot: { internal_notes } });
        await open('.q-btn');
        await choose('sunset');
        await type(fr.templateDaysList.internalNotes, `${internal_notes}é`);
        await click(fr.templateDaysList.saveSlot);
        expect(slots.get('slot-1')).toMatchObject({ product_id: 'rabaska', internal_notes });

        await type(fr.templateDaysList.internalNotes, internal_notes);
        await click(fr.templateDaysList.saveSlot);
        expect(slots.get('slot-1')).toMatchObject({ product_id: 'sunset', internal_notes });
    });

    it.each([
        { change: 'the same time, typed again', act: () => type(fr.templateDaysList.departureTime, '10:00'), asks: false },
        { change: 'another time', act: () => type(fr.templateDaysList.departureTime, '10:30'), asks: true },
        { change: 'the same ticket types, in another order', act: (page) => page.chooseTicketTypes(['child', 'adult']), asks: false },
        { change: 'fewer ticket types', act: (page) => page.chooseTicketTypes(['child']), asks: true },
    ] as { change: string; act: (page: Page) => Promise<void>; asks: boolean }[])('asks before it closes only when a change would be lost: $change', async ({ act, asks }) => {
        const ticket_setup = JSON.stringify({ ...JSON.parse(TICKET_SETUP), allowed_ticket_type_ids: ['adult', 'child'] });
        const page = await mountPage({ slot: { ticket_setup } });
        await page.open('.q-btn');

        await act(page);
        await click(fr.templateDaysList.cancel);

        expect(question() !== null).toBe(asks);
    });

    it('asks for a product when the slot has lost its own, and closes without a question', async () => {
        const { open, dialogText } = await mountPage({ slot: { product_id: 'deleted-product' } });
        await open('.q-btn');

        expect(dialogText()).toContain(fr.templateDaysList.productMissingNotice);
        expect(dialogText()).toContain("Prévu jusqu'ici : Capacité : 8 · Canot · Boucle");

        await click(fr.templateDaysList.cancel);
        expect(question()).toBeNull();
    });

    it('leads to the products when the program has none', async () => {
        const { open, dialogText } = await mountPage({ products: [] });
        await open('[data-testid="add"]');

        expect(dialogText()).toContain(fr.templateDaysList.noProducts);
        expect(document.querySelector('.q-dialog a')?.getAttribute('href')).toBe('/all/products/program-1');
    });

    it.each([fr.templateDaysList.addSlot, fr.templateDaysList.addSlotAndAnother])('says that a product is needed when the program has none: %s', async (label) => {
        const { page, slots, open } = await mountPage({ products: [] });
        const notify = vi.spyOn(page.vm.$q, 'notify');
        await open('[data-testid="add"]');

        await click(label);

        expect(notify).toHaveBeenCalledExactlyOnceWith({ type: 'negative', message: 'Le produit est obligatoire.' });
        expect(slots.size).toBe(1);
    });
});

describe('the name of a template day', () => {
    const nameField = (page: VueWrapper) => page.get<HTMLInputElement>(`input[aria-label="${fr.templateDaysList.name}"]`);

    it.each([
        ['is too long', 'é'.repeat(256), 'Trop long : 255 caractères au maximum.'],
        ['is missing', '  ', fr.templateDaysList.nameRequired],
    ])('is refused next to its field when it %s', async (_case, typed, message) => {
        const { page, savedName } = await mountPage({});
        const field = nameField(page);
        await field.setValue(typed);
        await click(fr.templateDaysList.saveChanges);

        expect(field.element.closest('.q-field')?.textContent).toContain(message);
        expect(document.activeElement).toBe(field.element);
        expect(savedName()).toBe('Semaine');
    });

    it('is saved without its outer spaces', async () => {
        const { page, savedName } = await mountPage({});
        expect(nameField(page).element.value).toBe('Semaine');
        await nameField(page).setValue(` ${'é'.repeat(255)} `);
        await click(fr.templateDaysList.saveChanges);

        expect(savedName()).toBe('é'.repeat(255));
    });
});
