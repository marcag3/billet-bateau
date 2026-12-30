import { enableAutoUnmount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef, type Component } from 'vue';
import { z } from 'zod';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
// Before the pages: the model of the template days asks for the context while it is imported.
import { powerSyncContext } from '../mocks/powersync-context';
import AppBoatTypeForm from '../../components/molecules/AppBoatTypeForm.vue';
import AppPolylineTraceField from '../../components/molecules/AppPolylineTraceField.vue';
import AppWaterRouteForm from '../../components/molecules/AppWaterRouteForm.vue';
import AppGuideUpsertModal from '../../components/organisms/AppGuideUpsertModal.vue';
import AppProductUpsertModal from '../../components/organisms/AppProductUpsertModal.vue';
import AppTicketTypeUpsertModal from '../../components/organisms/AppTicketTypeUpsertModal.vue';
import AppBoatEditPage from '../../pages/AppBoatEditPage.vue';
import AppProgramEditPage from '../../pages/AppProgramEditPage.vue';
import AppTemplateDayEditPage from '../../pages/AppTemplateDayEditPage.vue';
import { whileWriting } from '../../powersync/writes-in-progress';
import fr from '../../utilities/locales/fr';
import { button, question, settleDialogs } from '../mocks/dialogs';
import { saveAction } from '../mocks/in-memory-transactor';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { tripDialog } from '../mocks/trip-dialog';

const mocks = vi.hoisted(() => ({ context: { collections: {} } as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

enableAutoUnmount(afterEach);

type Row = { id: string } & Record<string, unknown>;

const program_id = 'program-1';
const PRODUCT = '01HZY7R5TS4QXF58T1TEF0C8WX';
const OTHER_PRODUCT = '01HZY7R5TS4QXF58T1TEF0C8WY';
const TRACE = '{"type":"LineString","coordinates":[[-73.5673,45.5017],[-73.5540,45.5080]]}';
const setup = (min_per_booking: number) =>
    JSON.stringify({ policy: 'custom', allowed_ticket_type_ids: ['adult'], min_per_booking, max_per_booking: null, notes: null });

const ROWS: Record<string, Row[]> = {
    programs: [
        {
            id: program_id,
            name: 'Avant',
            slug: 'avant',
            description: 'Avant',
            theme_color: '#000000',
            start_date: '2026-01-01',
            end_date: '2026-12-31',
            timezone: 'America/Toronto',
            booking_questions: '["Repas ?"]',
            email_signature: null,
            is_active: 1,
            line_1: '1, quai Nord',
            line_2: null,
            city: 'Québec',
            postal_code: 'G1K 1A1',
            country: 'Canada',
        },
    ],
    program_user: [{ id: 'member', program_id, user_id: 'user-1', role: 'owner' }],
    boats: [{ id: 'boat-1', program_id, name: 'Avant', capacity: 4, notes: 'Avant', boat_type_id: 'type-1', retired_at: null }],
    boat_types: [
        { id: 'type-1', program_id, name: 'Avant' },
        { id: 'type-2', program_id, name: 'Voilier' },
    ],
    water_routes: [
        { id: 'route-1', program_id, name: 'Avant', duration_minutes: 45, preparation_minutes: null, trace: null },
        { id: 'route-2', program_id, name: 'Tour', duration_minutes: 45, preparation_minutes: 10, trace: null },
    ],
    products: [
        { id: PRODUCT, program_id, name: 'Avant', description: 'Avant', capacity: 10, boat_type_id: 'type-1', water_route_id: 'route-1', banner_object_key: null },
        { id: OTHER_PRODUCT, program_id, name: 'Canot', description: null, capacity: 3, boat_type_id: null, water_route_id: 'route-2', banner_object_key: null },
    ],
    ticket_types: [
        { id: 'adult', program_id, title: 'Avant', price_cents: 2500, is_pay_what_you_can: 0, min_per_purchase: 0, max_per_purchase: 8, depends_on_ticket_type_id: 'child', max_per_reference_ticket: 2 },
        { id: 'child', program_id, title: 'Enfant', price_cents: 0, is_pay_what_you_can: 0, min_per_purchase: 0, max_per_purchase: null, depends_on_ticket_type_id: null, max_per_reference_ticket: null },
    ],
    guides: [{ id: 'guide-1', program_id, name: 'Avant', staff_user_id: null, retired_at: null }],
    trips: [{ id: 'trip-1', program_id, product_id: PRODUCT, scheduled_departure_at: '2026-06-15T15:00:42Z', ticket_setup: null }],
    template_days: [{ id: 'day-1', program_id, name: 'Avant' }],
    template_day_slots: [
        { id: 'slot-1', template_day_id: 'day-1', product_id: PRODUCT, sort_order: 0, departure_time: '10:00:00', capacity: 10, boat_type_id: 'type-1', water_route_id: 'route-1', ticket_setup: null, internal_notes: 'Avant' },
    ],
};

const modules = import.meta.glob<Record<string, unknown>>('../../powersync/*.collection.ts', { eager: true });
/** Those of the app: they check the whole row at each change. */
const schemaOf = (name: string) =>
    Object.values(modules[`../../powersync/${name.replaceAll('_', '-')}.collection.ts`]!).find(
        (value) => value instanceof z.ZodObject,
    ) as unknown as z.ZodType<Row>;

type Form = {
    name: string;
    table: string;
    id: string;
    open: () => Promise<VueWrapper>;
    save: string;
    /** What staff type here, and what it changes in the row. */
    typed: [label: string, value: string, columns: Record<string, unknown>];
    /** What another device changes meanwhile. */
    elsewhere: Record<string, unknown>;
};

const inDialog = (dialog: Parameters<typeof mountPage>[0], id: string, table: string) => async () => {
    const wrapper = mountPage(dialog);
    ((wrapper.getComponent(dialog as Component) as unknown as VueWrapper).vm as unknown as { openEditModal: (row: Row) => void }).openEditModal(structuredClone(ROWS[table]!.find((row) => row.id === id)!));
    await settleDialogs();

    return wrapper;
};

const inPage = (page: Parameters<typeof mountPage>[0], path = '/', props = {}) => async () => {
    const elsewhere = { template: '<div />' };
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/:programId/form/:boatId?', name: 'trips', component: page, props: () => props },
            { path: '/:programId/days/:templateDayId', name: 'day', component: page },
            ...['programs.list', 'boats.list', 'boats.edit', 'template-days.list', 'products.list', 'control.voyages.edit', 'programs.control'].map((name) => ({
                path: `/${name}/:programId?/:boatId?/:voyageId?`,
                name,
                component: elsewhere,
            })),
        ],
    });
    await router.push(`/${program_id}${path}`);
    const wrapper = mountPage(RouterView, { router, stubs: { AppDayCalendar: true, [AppPolylineTraceField.__name ?? '']: true } });
    await settleDialogs();

    return wrapper;
};

const openSlot = async () => {
    const wrapper = await inPage(AppTemplateDayEditPage, '/days/day-1')();
    (wrapper.findComponent(AppTemplateDayEditPage).vm as unknown as { openEditSlotDialogByEventId: (id: string) => void }).openEditSlotDialogByEventId('slot-1');
    await settleDialogs();

    return wrapper;
};

const forms: Form[] = [
    {
        name: 'a boat',
        table: 'boats',
        id: 'boat-1',
        open: inPage(AppBoatEditPage, '/form/boat-1'),
        save: fr.boatsList.saveChanges,
        typed: [fr.boatsList.name, 'Après', { name: 'Après' }],
        elsewhere: { capacity: 6, notes: 'Ailleurs', boat_type_id: 'type-2' },
    },
    {
        name: 'a boat type',
        table: 'boat_types',
        id: 'type-1',
        open: inPage(AppBoatTypeForm, '/form', { programId: program_id, boatTypeId: 'type-1' }),
        save: fr.boatTypesList.save,
        typed: ['Nom', 'Après', { name: 'Après' }],
        elsewhere: { banner_object_key: 'image' },
    },
    {
        name: 'a route',
        table: 'water_routes',
        id: 'route-1',
        open: inPage(AppWaterRouteForm, '/form', { programId: program_id, waterRouteId: 'route-1' }),
        save: fr.waterRoutesList.save,
        typed: [fr.waterRoutesList.name, 'Après', { name: 'Après' }],
        elsewhere: { duration_minutes: 90, preparation_minutes: 20, trace: TRACE },
    },
    {
        name: 'a program',
        table: 'programs',
        id: program_id,
        open: inPage(AppProgramEditPage, '/form'),
        save: fr.programsEdit.submit,
        typed: [fr.programsCreate.name, 'Après', { name: 'Après' }],
        elsewhere: { description: 'Ailleurs', slug: 'ailleurs', theme_color: '#ffffff', end_date: '2027-01-31', booking_questions: '["Allergies ?"]', city: 'Lévis' },
    },
    {
        name: 'the address of a program',
        table: 'programs',
        id: program_id,
        open: inPage(AppProgramEditPage, '/form'),
        save: fr.programsEdit.submit,
        typed: [fr.programsCreate.city, 'Lévis', { city: 'Lévis' }],
        elsewhere: { line_1: '2, quai Sud', postal_code: 'G6V 1A1' },
    },
    {
        name: 'a product',
        table: 'products',
        id: PRODUCT,
        open: inDialog(AppProductUpsertModal, PRODUCT, 'products'),
        save: fr.productsList.save,
        typed: [fr.productsList.name, 'Après', { name: 'Après' }],
        elsewhere: { description: 'Ailleurs', capacity: 12, boat_type_id: 'type-2', water_route_id: 'route-2' },
    },
    {
        name: 'a ticket type',
        table: 'ticket_types',
        id: 'adult',
        open: inDialog(AppTicketTypeUpsertModal, 'adult', 'ticket_types'),
        save: fr.ticketTypesList.save,
        typed: ['Titre', 'Après', { title: 'Après' }],
        elsewhere: { price_cents: 3000, min_per_purchase: 1, max_per_purchase: 6, depends_on_ticket_type_id: null, max_per_reference_ticket: null },
    },
    {
        name: 'a guide',
        table: 'guides',
        id: 'guide-1',
        open: inDialog(AppGuideUpsertModal, 'guide-1', 'guides'),
        save: fr.guidesList.saveChanges,
        typed: ['Nom', 'Après', { name: 'Après' }],
        elsewhere: { retired_at: '2026-06-15T12:00:00Z' },
    },
    {
        name: 'a trip',
        table: 'trips',
        id: 'trip-1',
        open: inPage(tripDialog(), '/form?tripModal=edit&tripId=trip-1'),
        save: fr.tripsList.saveChanges,
        typed: [fr.tripsList.scheduledDepartureTime, '11:30', { scheduled_departure_at: '2026-06-15T15:30:00.000Z' }],
        elsewhere: { product_id: OTHER_PRODUCT, ticket_setup: setup(2) },
    },
    {
        name: 'the day of a trip',
        table: 'trips',
        id: 'trip-1',
        open: inPage(tripDialog(), '/form?tripModal=edit&tripId=trip-1'),
        save: fr.tripsList.saveChanges,
        typed: [fr.tripsList.scheduledDepartureDate, '2026-06-20', { scheduled_departure_at: '2026-06-20T18:00:00.000Z' }],
        elsewhere: { scheduled_departure_at: '2026-06-15T18:00:00.000Z' },
    },
    {
        name: 'the name of a template day',
        table: 'template_days',
        id: 'day-1',
        open: inPage(AppTemplateDayEditPage, '/days/day-1'),
        save: fr.templateDaysList.saveChanges,
        typed: [fr.templateDaysList.name, 'Après', { name: 'Après' }],
        elsewhere: {},
    },
    {
        name: 'a slot of a template day',
        table: 'template_day_slots',
        id: 'slot-1',
        open: openSlot,
        save: fr.templateDaysList.saveSlot,
        typed: [fr.templateDaysList.internalNotes, 'Après', { internal_notes: 'Après' }],
        elsewhere: { departure_time: '14:00:00', product_id: OTHER_PRODUCT, capacity: 3, boat_type_id: null, water_route_id: 'route-2', ticket_setup: setup(3) },
    },
];

const table = (name: string) =>
    (mocks.context.collections as Record<string, { value: ReturnType<typeof localCollection<Row>> }>)[name]!.value;

const field = (label: string) =>
    [...document.querySelectorAll<HTMLInputElement>('form :is(input, textarea)')].find((input) =>
        (input.getAttribute('aria-label') ?? input.closest('label')?.textContent ?? '').trim().startsWith(label),
    )!;

async function type(label: string, value: string): Promise<void> {
    field(label).value = value;
    field(label).dispatchEvent(new Event('input'));
    await settleDialogs();
}

async function sync({ table: name, id, elsewhere }: Form): Promise<void> {
    table(name).update(id, (draft) => void Object.assign(draft, elsewhere));
    await settleDialogs();
}

/** Submits, and says yes to the question of a trip that moves. */
async function save({ save: label }: Form): Promise<void> {
    button(label).click();
    await settleDialogs();
    [...(question()?.querySelectorAll('button') ?? [])].at(-1)?.click();
    await settleDialogs();
}

const notices = () => [...document.querySelectorAll('.q-notification')].map((notice) => notice.textContent).join();

let endOfOtherWrite: () => void;

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:00:00Z') });
    saveAction.mockClear();
    Object.assign(mocks.context, {
        activeProgramIdRef: ref(program_id),
        currentUserIdRef: ref('user-1'),
        collections: Object.fromEntries(Object.entries(ROWS).map(([name, rows]) => [name, shallowRef(localCollection(structuredClone(rows), schemaOf(name)))])),
    });
});

afterEach(async () => {
    endOfOtherWrite?.();
    // The notices of a test would hide those of the next one.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(notices()).toBe('');
    vi.useRealTimers();
});

describe.each(forms)('the form of $name', (form) => {
    const saved = () => structuredClone(table(form.table).get(form.id));

    it('saves only what was typed in it, while it cannot show yet what another device changed', async () => {
        await form.open();
        // Another write of this tab: the forms wait for its end.
        void whileWriting(() => new Promise<void>((resolve) => (endOfOtherWrite = resolve)));
        await sync(form);
        const before = saved();
        const [label, value, columns] = form.typed;
        await type(label, value);

        await save(form);

        expect(notices()).toContain('check_circle');
        expect(saved()).toEqual(expect.objectContaining(schemaOf(form.table).parse({ ...before, ...columns })));
    });

    it('writes nothing when nothing was typed', async () => {
        await form.open();
        void whileWriting(() => new Promise<void>((resolve) => (endOfOtherWrite = resolve)));
        await sync(form);
        const before = saved();
        saveAction.mockClear();

        await save(form);

        expect(notices()).toContain('check_circle');
        expect(saved()).toEqual(before);
        expect(saveAction.mock.calls.flatMap(([mutations]) => mutations)).toEqual([]);
    });
});

type Followed = { form: Form; shown: Record<string, string> };

describe('a dialog that is open while another device changes its row', () => {
    const cases: Followed[] = [
        { form: forms.find(({ table: name }) => name === 'products')!, shown: { [fr.productsList.productDescription]: 'Ailleurs', [fr.productsList.capacity]: '12' } },
        { form: forms.find(({ table: name }) => name === 'ticket_types')!, shown: { [fr.ticketTypesList.maxPerPurchase]: '6' } },
        { form: forms.find(({ table: name }) => name === 'template_day_slots')!, shown: { [fr.templateDaysList.departureTime]: '14:00' } },
    ];

    it.each(cases.map((followed) => ({ ...followed, name: followed.form.name })))('shows it, and keeps what is typed: $name', async ({ form, shown }) => {
        await form.open();
        const [label, value] = form.typed;
        await type(label, value);

        await sync(form);

        for (const [other, text] of Object.entries(shown)) {
            expect(field(other).value).toBe(text);
        }
        expect(field(label).value).toBe(value);
    });

    it('keeps what is typed for a product that another device deletes, and says that it cannot be saved', async () => {
        const form = cases[0]!.form;
        await form.open();
        await type(form.typed[0], 'Après');
        table('products').delete(PRODUCT);
        await settleDialogs();
        expect(field(form.typed[0]).value).toBe('Après');

        await save(form);

        expect(field(form.typed[0]).value).toBe('Après');
        expect(notices()).toContain(fr.productsList.errorGeneric);
    });
});
