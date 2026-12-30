import { enableAutoUnmount, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, shallowRef, type Component } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView, type Router } from 'vue-router';
import AppControlPanelStartVoyageModal from '../../components/control-panel/AppControlPanelStartVoyageModal.vue';
import AppControlPanelTicketSelectDialog from '../../components/control-panel/AppControlPanelTicketSelectDialog.vue';
import AppControlPanelWalkInBookingDialog from '../../components/control-panel/AppControlPanelWalkInBookingDialog.vue';
import AppControlVoyageEditDialog from '../../components/control-panel/AppControlVoyageEditDialog.vue';
import AppBookingTicketDialog from '../../components/molecules/AppBookingTicketDialog.vue';
import AppImageCropDialog from '../../components/molecules/AppImageCropDialog.vue';
import AppGuideUpsertModal from '../../components/organisms/AppGuideUpsertModal.vue';
import AppProductUpsertModal from '../../components/organisms/AppProductUpsertModal.vue';
import AppTicketTypeUpsertModal from '../../components/organisms/AppTicketTypeUpsertModal.vue';
import AppWaterRouteSelectField from '../../components/organisms/AppWaterRouteSelectField.vue';
import PublicCustomerBookingSeatsDialog from '../../components/public-customer/PublicCustomerBookingSeatsDialog.vue';
import PublicCustomerBookingTripDialog from '../../components/public-customer/PublicCustomerBookingTripDialog.vue';
import AppBoatTypeSelectField from '../../components/ui/AppBoatTypeSelectField.vue';
import type { CustomerBooking } from '../../composables/useCustomerBookings';
import type { BookingTripOption } from '../../models/public-booking/public-booking.types';
import AppTemplateDayEditPage from '../../pages/AppTemplateDayEditPage.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { cropper } from '../mocks/cropper';
import { button, pressEscape, question, settleDialogs } from '../mocks/dialogs';
import { powerSyncContext } from '../mocks/powersync-context';
import { tripDialog } from '../mocks/trip-dialog';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({
    context: { collections: {} } as Record<string, unknown>,
}));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));

vi.mock('cropperjs', async () => (await import('../mocks/cropper')).cropperModule);

enableAutoUnmount(afterEach);

const program_id = 'program-1';
const named = (id: string, name: string, rest = {}) => ({ id, program_id, name, ...rest });
const product = named('product-1', 'Rabaska', {
    description: 'Tour',
    capacity: 10,
    boat_type_id: 'type-1',
    water_route_id: 'route-1',
    banner_object_key: null,
});
const guide = named('guide-1', 'Marie');
const ticketType = {
    id: 'adult',
    program_id,
    title: 'Adulte',
    price_cents: 2500,
    is_pay_what_you_can: false,
    min_per_purchase: 0,
    max_per_purchase: null,
    depends_on_ticket_type_id: null,
    max_per_reference_ticket: null,
};

function useData(): void {
    const rows: Record<string, { id: string }[]> = {
        programs: [named(program_id, 'Programme', { booking_questions: null, timezone: 'America/Toronto' })],
        products: [product],
        boat_types: [named('type-1', 'Canot')],
        water_routes: [named('route-1', 'Boucle', { duration_minutes: 45, trace: '' })],
        boats: [named('boat-1', 'Alouette'), named('boat-2', 'Bernache')],
        guides: [guide],
        ticket_types: [ticketType],
        trips: [named('trip-1', '', { product_id: 'product-1', scheduled_departure_at: '2026-06-15T15:00:00Z' })],
        voyages: [
            {
                id: 'voyage-1',
                program_id,
                trip_id: 'trip-1',
                water_route_id: 'route-1',
                status: 'ready',
                scheduled_departure_at: '2026-06-15T15:00:00Z',
                started_at: null,
                arrived_at: null,
            } as { id: string },
        ],
        voyage_boat: [{ id: 'vb-1', voyage_id: 'voyage-1', boat_id: 'boat-1' } as { id: string }],
        voyage_guide: [],
        passengers: [],
        bookings: [],
        booking_tickets: [],
        template_days: [named('day-1', 'Semaine')],
        template_day_slots: [
            {
                id: 'slot-1',
                template_day_id: 'day-1',
                product_id: 'product-1',
                sort_order: 0,
                departure_time: '10:00:00',
                capacity: 10,
                boat_type_id: 'type-1',
                water_route_id: 'route-1',
                ticket_setup: null,
                internal_notes: null,
            } as { id: string },
        ],
    };
    // The template day slots keep the first context they get.
    Object.assign(mocks.context, {
        activeProgramIdRef: ref(program_id),
        hasBootstrappedCollection: ref(true),
        collections: Object.fromEntries(
            Object.entries(rows).map(([name, list]) => [name, shallowRef(localCollection(list))]),
        ),
    });
}

const customerBooking = {
    status: 'upcoming',
    summary: { id: 'booking-1', productName: 'Rabaska', departureAt: '2026-06-15T15:00:00Z', timezone: 'America/Toronto' },
    ticketTypes: [ticketType],
    ticketQuantities: { adult: 2 },
    ticketPrices: {},
    total: null,
    minTickets: 1,
} as unknown as CustomerBooking;

type Case = {
    file: string;
    /** The id of its title. */
    title: string;
    content: () => Component;
    path?: string;
    open?: (router: Router) => unknown;
    change: () => unknown;
    /** The button that closes it. */
    closeButton: string;
    /** Its parent says while it saves. */
    savedByParent?: true;
};

const isOpen = ref(false);
const isSaving = ref(false);

/** A dialog that its parent opens with a model. */
const withModel = (component: Component, model: string, props: Record<string, unknown> = {}) => () =>
    defineComponent({
        setup: () => () =>
            h(component, {
                ...props,
                [model]: isOpen.value,
                [`onUpdate:${model}`]: (value: boolean) => (isOpen.value = value),
                isSaving: isSaving.value,
                submitting: isSaving.value,
            }),
    });

const modal = ref<{ openEditModal: (row: unknown) => void } | null>(null);
/** A dialog that opens itself. */
const withRef = (component: Component, props: Record<string, unknown> = {}) => () =>
    defineComponent({ setup: () => () => h(component, { ref: modal, ...props }) });

async function type(label: string, value: string): Promise<void> {
    const input = document.querySelector(
        `.q-dialog :is(input, textarea)[aria-label="${label}"]`,
    ) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
}

const cases: Case[] = [
    {
        file: 'components/control-panel/AppControlPanelStartVoyageModal.vue',
        title: 'start-voyage-title',
        savedByParent: true,
        content: withModel(AppControlPanelStartVoyageModal, 'open', {
            boatOptions: [
                { label: 'Alouette', value: 'boat-1' },
                { label: 'Bernache', value: 'boat-2' },
            ],
            guideOptions: [],
            initialBoatIds: ['boat-1'],
            initialGuideIds: [],
            departureTimes: [],
            boardedCount: 1,
            bookedCount: 2,
        }),
        change: () => document.querySelector<HTMLElement>('.q-dialog .q-chip__icon--remove')?.click(),
        closeButton: fr.common.cancel,
    },
    {
        file: 'components/control-panel/AppControlPanelTicketSelectDialog.vue',
        title: 'ticket-select-title',
        content: withModel(AppControlPanelTicketSelectDialog, 'open', {
            confirmLabel: (count: number) => `Embarquer (${count})`,
            cancelLabel: fr.common.cancel,
            tickets: [{ id: 'ticket-1', name: 'Marie', booking_id: 'booking-1', ticket_type_id: 'adult' }],
            ticketTypeTitlesById: {},
            onConfirm: async () => false,
        }),
        // Only an answer that the device refused is lost.
        change: () => button('Embarquer (1)').click(),
        closeButton: fr.common.cancel,
    },
    {
        file: 'components/control-panel/AppControlPanelWalkInBookingDialog.vue',
        title: 'walk-in-title',
        content: withModel(AppControlPanelWalkInBookingDialog, 'open', {
            ticketTypeOptions: [ticketType],
            formatTicketTypePrice: () => '25,00 $',
            bookingQuestions: ['Allergies ?'],
            departure: '12 h',
            unavailableReason: '',
            seats: { capacity: 10, shown: 2, held: 2, free: 8, awaited: 2 },
            ticketConstraints: null,
            suggestGuests: () => [],
            onConfirm: async () => true,
        }),
        change: () => button('Ajouter un billet Adulte').click(),
        closeButton: fr.common.cancel,
    },
    {
        file: 'components/control-panel/AppControlVoyageEditDialog.vue',
        title: 'voyage-edit-title',
        content: withModel(AppControlVoyageEditDialog, 'open', { voyageId: 'voyage-1' }),
        change: () => type(fr.programsControlAdmin.startedAt, '2026-06-15T11:05'),
        closeButton: fr.common.close,
    },
    {
        file: 'components/molecules/AppBookingTicketDialog.vue',
        title: 'booking-ticket-title',
        savedByParent: true,
        content: withModel(AppBookingTicketDialog, 'open', {
            title: 'Billet',
            submitLabel: fr.common.save,
            initialValues: { ticketTypeId: 'adult', name: 'Marie', email: '', country: 'CA' },
            ticketTypeOptions: [{ label: 'Adulte', value: 'adult' }],
        }),
        change: () => type(fr.programsControl.passengerName, 'Luc'),
        closeButton: fr.common.cancel,
    },
    {
        file: 'components/molecules/AppImageCropDialog.vue',
        title: 'image-crop-title',
        content: withModel(AppImageCropDialog, 'modelValue', {
            imageFile: new File(['x'], 'photo.jpg', { type: 'image/jpeg' }),
            aspectRatio: 1,
            fileName: 'photo.jpg',
            mimeType: 'image/jpeg',
        }),
        change: () => cropper.canvas?.dispatchEvent(new Event('action')),
        closeButton: fr.common.cancel,
    },
    {
        file: 'components/organisms/AppGuideUpsertModal.vue',
        title: 'guide-form-title',
        content: withRef(AppGuideUpsertModal),
        open: () => modal.value?.openEditModal(guide),
        change: () => type(fr.guidesList.name, 'Luc'),
        closeButton: fr.common.cancel,
    },
    {
        file: 'components/organisms/AppProductUpsertModal.vue',
        title: 'product-form-title',
        content: withRef(AppProductUpsertModal),
        open: () => modal.value?.openEditModal(product),
        change: () => type(fr.productsList.name, 'Canot'),
        closeButton: fr.productsList.cancel,
    },
    {
        file: 'components/organisms/AppTicketTypeUpsertModal.vue',
        title: 'ticket-type-form-title',
        content: withRef(AppTicketTypeUpsertModal),
        open: () => modal.value?.openEditModal(ticketType),
        change: () => type(fr.ticketTypesList.typeTitle, 'Enfant'),
        closeButton: fr.ticketTypesList.cancel,
    },
    {
        file: 'components/organisms/AppTripUpsertModal.vue',
        title: 'trip-form-title',
        content: () => tripDialog(modal),
        open: () => modal.value?.openEditModal('trip-1'),
        change: () => type(fr.tripsList.scheduledDepartureTime, '16:30'),
        closeButton: fr.common.dismiss,
    },
    {
        file: 'components/organisms/AppWaterRouteSelectField.vue',
        title: 'water-route-form-title',
        content: withRef(AppWaterRouteSelectField, { modelValue: 'route-1', programId: program_id, label: 'Parcours' }),
        open: () => button('Modifier : Boucle').click(),
        change: () => type(fr.waterRoutesList.name, 'Rivière'),
        closeButton: fr.common.dismiss,
    },
    {
        file: 'components/public-customer/PublicCustomerBookingSeatsDialog.vue',
        title: 'reduce-seats-title',
        savedByParent: true,
        content: withModel(PublicCustomerBookingSeatsDialog, 'modelValue', { booking: customerBooking }),
        change: () => button('Retirer un billet Adulte').click(),
        closeButton: fr.publicCustomerBookings.close,
    },
    {
        file: 'components/public-customer/PublicCustomerBookingTripDialog.vue',
        title: 'change-trip-title',
        savedByParent: true,
        content: withModel(PublicCustomerBookingTripDialog, 'modelValue', {
            booking: customerBooking,
            trips: [
                { id: 'trip-2', product_name: 'Rabaska', scheduled_departure_at: '2026-06-16T15:00:00Z' },
            ] as BookingTripOption[],
            errorMessage: '',
        }),
        change: () => document.querySelector<HTMLElement>('[data-testid="pick-trip"]')?.click(),
        closeButton: fr.publicCustomerBookings.close,
    },
    {
        file: 'components/ui/AppBoatTypeSelectField.vue',
        title: 'boat-type-form-title',
        content: withRef(AppBoatTypeSelectField, { modelValue: 'type-1', programId: program_id, label: 'Type' }),
        open: () => button('Modifier : Canot').click(),
        change: () => type(fr.boatTypesList.name, 'Rabaska'),
        closeButton: fr.common.dismiss,
    },
    {
        file: 'pages/AppTemplateDayEditPage.vue',
        title: 'template-day-slot-title',
        content: withRef(AppTemplateDayEditPage),
        path: '/program-1/day-1',
        open: () => document.querySelector<HTMLElement>('[data-testid="slot-calendar"] button')?.click(),
        change: () => type(fr.templateDaysList.departureTime, '12:00'),
        closeButton: fr.templateDaysList.cancel,
    },
];

async function openDialog({ content, path = '/program-1', open = () => (isOpen.value = true) }: Case) {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/:programId/:templateDayId?', name: 'trips', component: content() },
            { path: '/days/:programId', name: 'template-days.list', component: { render: () => null } },
        ],
    });
    await router.push(path);
    mount(RouterView, {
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
                    template: `<div data-testid="slot-calendar"><slot name="day-body" :scope="{
                        timestamp: { date: '2000-01-01' }, timeStartPos: () => 0, timeDurationHeight: () => 10 }" /></div>`,
                },
                PublicProgramBookingTripStep: {
                    template: `<button data-testid="pick-trip" @click="$emit('continue', 'trip-2')" />`,
                },
            },
        },
    });
    await settleDialogs();
    await open(router);
    await settleDialogs();
    return router;
}

const dialog = (title: string) => document.querySelector(`[aria-labelledby="${title}"]`);

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:50:00Z') });
    useData();
    isOpen.value = false;
    isSaving.value = false;
});

afterEach(() => {
    vi.useRealTimers();
});

describe.each(cases)('the form of $file', (form) => {
    it('closes with Escape at once while nothing changed', async () => {
        await openDialog(form);
        expect(dialog(form.title)).not.toBeNull();

        pressEscape();
        await settleDialogs();

        expect(question()).toBeNull();
        expect(dialog(form.title)).toBeNull();
    });

    it.each([
        { way: 'Escape', close: pressEscape },
        { way: form.closeButton, close: () => button(form.closeButton).click() },
    ])('asks before $way loses a change', async ({ close }) => {
        await openDialog(form);
        await form.change();
        await settleDialogs();

        close();
        await settleDialogs();
        expect(question()).not.toBeNull();

        button(fr.unsavedChanges.keepEditing).click();
        await settleDialogs();
        expect(dialog(form.title)).not.toBeNull();

        close();
        await settleDialogs();
        button(fr.unsavedChanges.discard).click();
        await settleDialogs();
        expect(question()).toBeNull();
        expect(dialog(form.title)).toBeNull();
    });
});

it.each(cases.filter(({ savedByParent }) => savedByParent))(
    'the form of $file stays open while it saves',
    async (form) => {
        await openDialog(form);
        isSaving.value = true;
        await settleDialogs();

        pressEscape();
        await settleDialogs();

        expect(dialog(form.title)).not.toBeNull();
    },
);

it('covers every dialog made with AppFormDialog', () => {
    const sources = import.meta.glob<string>(['../../{components,layouts,pages}/**/*.vue'], {
        query: '?raw',
        import: 'default',
        eager: true,
    });
    const users = Object.keys(sources).filter((file) => sources[file].includes('<AppFormDialog'));

    expect(users.map((file) => file.replace('../../', '')).sort()).toEqual(cases.map(({ file }) => file).sort());
});

const tripForm = cases.find(({ title }) => title === 'trip-form-title') as Case;

describe('the trip form, which the address opens', () => {
    it('asks before the Back button loses a change', async () => {
        const router = await openDialog(tripForm);
        await tripForm.change();
        await settleDialogs();

        router.back();
        await settleDialogs();
        expect(question()).not.toBeNull();
        button(fr.unsavedChanges.keepEditing).click();
        await settleDialogs();
        expect(dialog(tripForm.title)).not.toBeNull();

        router.back();
        await settleDialogs();
        button(fr.unsavedChanges.discard).click();
        await settleDialogs();
        expect(dialog(tripForm.title)).toBeNull();
    });
});
