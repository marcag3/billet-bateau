import { enableAutoUnmount, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, h, ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import AppTripUpsertModal from '../../components/organisms/AppTripUpsertModal.vue';
import { quasarOptions } from '../../quasar.options';
import fr from '../../utilities/locales/fr';
import { button, settleDialogs } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => mocks.context }));

enableAutoUnmount(afterEach);

const PROGRAM_ID = 'program-1';
const PRODUCT_ID = '01HZY7R5TS4QXF58T1TEF0C8WX';
/** In the order of the keys that PostgreSQL gives back. */
const STORED =
    '{"notes": "Groupe scolaire", "policy": "custom", "max_per_booking": 6, "min_per_booking": 2, "allowed_ticket_type_ids": ["adult", "deleted"]}';

async function openTrip(ticketSetup: string | null) {
    const collection = (rows: { id: string }[] = []) => shallowRef(localCollection(rows));
    const row = (id: string, rest: object) => ({ id, program_id: PROGRAM_ID, ...rest });
    const trips = collection([
        row('trip-1', {
            product_id: PRODUCT_ID,
            scheduled_departure_at: '2026-06-15T15:00:00Z',
            ticket_setup: ticketSetup,
        }),
    ]);
    mocks.context = {
        activeProgramIdRef: ref(PROGRAM_ID),
        hasBootstrappedCollection: ref(true),
        refreshOutboxSnapshot: vi.fn(),
        collections: {
            programs: collection([row(PROGRAM_ID, { timezone: 'America/Toronto' })]),
            products: collection([row(PRODUCT_ID, { name: 'Rabaska', capacity: 10 })]),
            boat_types: collection(),
            water_routes: collection(),
            ticket_types: collection([row('adult', { title: 'Adulte' }), row('child', { title: 'Enfant' })]),
            trips,
        },
    };
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            {
                path: '/:programId',
                name: 'trips',
                component: defineComponent({ setup: () => () => h(AppTripUpsertModal, { routeName: 'trips' }) }),
            },
        ],
    });
    await router.push(`/${PROGRAM_ID}?tripModal=edit&tripId=trip-1`);
    mount(RouterView, {
        attachTo: document.body,
        global: {
            plugins: [
                [Quasar, quasarOptions],
                router,
                createI18n({ legacy: false, locale: 'fr', messages: { fr } }),
            ],
        },
    });
    await settleDialogs();

    return () => (trips.value.get('trip-1') as unknown as { ticket_setup: string | null }).ticket_setup;
}

const field = (label: string) =>
    [...document.querySelectorAll<HTMLInputElement>('.q-dialog input, .q-dialog textarea')].find(
        (input) => input.getAttribute('aria-label') === label,
    );

async function type(label: string, value: string): Promise<void> {
    const input = field(label)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settleDialogs();
}

async function choose(selector: string, label: string): Promise<void> {
    [...document.querySelectorAll<HTMLElement>(selector)].find((element) => element.textContent?.trim() === label)!.click();
    await settleDialogs();
}

const save = () => button(fr.tripsList.saveChanges);

async function submit(): Promise<void> {
    save().click();
    await settleDialogs();
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T14:50:00Z') });
});

afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
});

it('shows the constraints of a trip and saves their changes', async () => {
    const savedSetup = await openTrip(STORED);
    expect([...document.querySelectorAll('.q-dialog .q-chip')].map((chip) => chip.textContent)).toEqual([
        expect.stringContaining('Adulte'),
        expect.stringContaining(fr.common.unknownTicketType),
    ]);
    expect(field(fr.templateDaysList.minPerBooking)?.value).toBe('2');
    expect(field(fr.templateDaysList.maxPerBooking)?.value).toBe('6');
    expect(field(fr.templateDaysList.constraintNotes)?.value).toBe('Groupe scolaire');

    await type(fr.templateDaysList.minPerBooking, '3');
    await type(fr.templateDaysList.maxPerBooking, '');
    await submit();

    expect(JSON.parse(savedSetup()!)).toEqual({
        policy: 'custom',
        allowed_ticket_type_ids: ['adult', 'deleted'],
        min_per_booking: 3,
        max_per_booking: null,
        notes: 'Groupe scolaire',
    });
});

it('adds constraints to a trip, once a ticket type is chosen', async () => {
    const savedSetup = await openTrip(null);
    await choose('.q-dialog .q-radio', fr.templateDaysList.ticketPolicyCustom);
    expect(save().disabled).toBe(true);

    field(fr.templateDaysList.allowedTicketTypes)!.click();
    await settleDialogs();
    await choose('.q-menu .q-item', 'Enfant');
    await submit();

    expect(JSON.parse(savedSetup()!)).toMatchObject({ policy: 'custom', allowed_ticket_type_ids: ['child'] });
});

it('removes the constraints of a trip', async () => {
    const savedSetup = await openTrip(STORED);
    await choose('.q-dialog .q-radio', fr.templateDaysList.ticketPolicyDefaults);
    await submit();

    expect(savedSetup()).toBeNull();
});

it('leaves the constraints out of a save that does not change them', async () => {
    const savedSetup = await openTrip(STORED);
    await type(fr.tripsList.scheduledDepartureTime, '16:30');
    await submit();

    expect(savedSetup()).toBe(STORED);
});
