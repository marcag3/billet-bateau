import type { TypedSchema } from 'vee-validate';
import { describe, expect, it } from 'vitest';
import numberLimits from '../../../../tests/Fixtures/number-limits.json';
import { createBoatCreateFormSchema } from '../../models/boats/boats.validation';
import { createProductUpsertFormSchema } from '../../models/products/products.validation';
import { ticketSetupErrors, type TicketSetupFormState } from '../../models/template-day-slots/template-day-slot-form';
import { createTicketTypeFormSchema } from '../../models/ticket-types/ticket-types.validation';
import { createWaterRouteFormSchema } from '../../models/water-routes/water-routes.validation';
import { setLocale, translate } from '../../utilities/i18n';

/** `saved` holds what the record already has, by field of the form. */
type FormField = { field: string; schema: (saved?: Record<string, never>) => TypedSchema; values: object };

const route = { name: 'Un', durationMinutes: 60, preparationMinutes: 15, traceGeoJson: '' };
const ticketType = {
    title: 'Un',
    price: '',
    isPayWhatYouCan: false,
    minPerPurchase: 0,
    maxPerPurchase: null,
    dependsOnTicketTypeId: 'adult',
    maxPerReferenceTicket: 2,
};
const routeSchema: FormField['schema'] = (saved = {}) => createWaterRouteFormSchema(translate, () => saved);
const ticketTypeSchema: FormField['schema'] = (saved = {}) => createTicketTypeFormSchema(translate, { saved: () => saved });

const formsByColumn: Record<string, FormField> = {
    'boats.capacity': {
        field: 'capacity',
        schema: (saved = {}) => createBoatCreateFormSchema(translate, () => saved),
        values: { name: 'Un', notes: '', boatTypeId: null },
    },
    'products.capacity': {
        field: 'capacity',
        schema: (saved = {}) => createProductUpsertFormSchema(translate, () => saved),
        values: { name: 'Un', description: '', boatTypeId: null, waterRouteId: null },
    },
    'water_routes.duration_minutes': { field: 'durationMinutes', schema: routeSchema, values: route },
    'water_routes.preparation_minutes': { field: 'preparationMinutes', schema: routeSchema, values: route },
    'ticket_types.price_cents': { field: 'price', schema: ticketTypeSchema, values: ticketType },
    'ticket_types.min_per_purchase': { field: 'minPerPurchase', schema: ticketTypeSchema, values: ticketType },
    'ticket_types.max_per_purchase': { field: 'maxPerPurchase', schema: ticketTypeSchema, values: ticketType },
    'ticket_types.max_per_reference_ticket': { field: 'maxPerReferenceTicket', schema: ticketTypeSchema, values: ticketType },
};

const cases = numberLimits.cases.map(({ type, column, max }) => {
    const isPrice = column === 'price_cents';
    const typed = (number: number): string => (isPrice ? (number / 100).toFixed(2) : String(number));
    const shownMax = (locale: string): string =>
        isPrice ? new Intl.NumberFormat(locale, { style: 'currency', currency: 'CAD' }).format(max / 100) : String(max);

    return { name: `${type}.${column}`, ...formsByColumn[`${type}.${column}`]!, max, isPrice, typed, shownMax };
});

it('knows a form for each number that the server limits', () => {
    expect(Object.keys(formsByColumn)).toEqual(numberLimits.cases.map(({ type, column }) => `${type}.${column}`));
});

describe.each(cases)('$name', ({ schema, values, field, max, isPrice, typed, shownMax }) => {
    const errorsOf = async (value: unknown, saved?: Record<string, unknown>) =>
        (await schema(saved as Record<string, never>).parse({ ...values, [field]: value })).errors.find(
            ({ path }) => path === field,
        )?.errors;

    it.each([
        ['fr', isPrice ? `Prix trop élevé : ${shownMax('fr-CA')} au maximum.` : `Trop grand : ${max} au maximum.`],
        ['en', isPrice ? `Price too high: at most ${shownMax('en-CA')}.` : `Too large: at most ${max}.`],
    ])('gives its limit in the language of the app: %s', async (locale, message) => {
        setLocale(locale);

        for (const tooLarge of [typed(max + 1), '99999999999', '99999999999999999999', '9'.repeat(400)]) {
            expect(await errorsOf(tooLarge)).toEqual([message]);
        }
        expect((await errorsOf(typed(max))) ?? []).not.toContain(message);
    });

    it('accepts a larger one that the record already has, and no other', async () => {
        setLocale('fr');
        const saved = { [field]: isPrice ? typed(max + 5) : max + 5 };

        expect((await errorsOf(typed(max + 5), saved)) ?? []).not.toContainEqual(expect.stringMatching(/^(Trop|Prix trop)/));
        expect(await errorsOf(typed(max + 6), saved)).toEqual([expect.stringMatching(/^(Trop|Prix trop)/)]);
    });
});

describe('the limits per booking of a slot or a trip', () => {
    const setup: TicketSetupFormState = {
        ticketPolicy: 'custom',
        allowedTicketTypeIds: ['adult'],
        minPerBooking: 1,
        maxPerBooking: null,
        constraintNotes: '',
    };

    it.each(['minPerBooking', 'maxPerBooking'] as const)('have the same limit: %s', (field) => {
        setLocale('fr');
        const errorOf = (value: number | string, saved?: TicketSetupFormState) =>
            ticketSetupErrors({ ...setup, [field]: value }, translate, saved)[field];

        expect(errorOf(9999)).toBeUndefined();
        expect(errorOf(10_000)).toBe('Trop grand : 9999 au maximum.');
        // The field keeps it as a text.
        expect(errorOf('99999999999999999999')).toBe('Trop grand : 9999 au maximum.');
        expect(errorOf(20_000, { ...setup, [field]: 20_000 })).toBeUndefined();
        expect(errorOf(20_001, { ...setup, [field]: 20_000 })).toBe('Trop grand : 9999 au maximum.');
    });
});
