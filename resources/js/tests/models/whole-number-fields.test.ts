import { describe, expect, it } from 'vitest';
import { createBoatCreateFormSchema } from '../../models/boats/boats.validation';
import { createProductUpsertFormSchema } from '../../models/products/products.validation';
import { createTicketTypeFormSchema } from '../../models/ticket-types/ticket-types.validation';
import { createWaterRouteFormSchema } from '../../models/water-routes/water-routes.validation';

const t = (key: string): string => key;
const boat = { name: 'Un', capacity: 12, notes: '', boatTypeId: null };
const product = { name: 'Un', description: '', capacity: 12, boatTypeId: null, waterRouteId: null };
const waterRoute = { name: 'Un', durationMinutes: 60, preparationMinutes: 15, traceGeoJson: '' };
const ticketType = {
    title: 'Un',
    price: '',
    isPayWhatYouCan: false,
    minPerPurchase: 0,
    maxPerPurchase: null,
    dependsOnTicketTypeId: 'adult',
    maxPerReferenceTicket: 2,
};

const FROM_ZERO = 'common.wholeNumberFromZero';
const FROM_ONE = 'common.wholeNumberFromOne';
const PREPARATION = 'waterRoutesList.preparationInvalid';

/** `empty` is what an empty field gives: an error, or the value to save. */
const fields = [
    { form: 'boat', schema: createBoatCreateFormSchema(t), values: boat, field: 'capacity', invalid: FROM_ZERO, empty: { error: 'boatsList.capacityRequired' } },
    { form: 'product', schema: createProductUpsertFormSchema(t), values: product, field: 'capacity', invalid: FROM_ONE, empty: { error: 'productsList.capacityRequired' } },
    { form: 'route', schema: createWaterRouteFormSchema(t), values: waterRoute, field: 'durationMinutes', invalid: FROM_ONE, empty: { error: 'waterRoutesList.durationRequired' } },
    { form: 'route', schema: createWaterRouteFormSchema(t), values: waterRoute, field: 'preparationMinutes', invalid: PREPARATION, empty: { error: PREPARATION } },
    { form: 'ticket type', schema: createTicketTypeFormSchema(t), values: ticketType, field: 'minPerPurchase', invalid: FROM_ZERO, empty: { value: 0 } },
    { form: 'ticket type', schema: createTicketTypeFormSchema(t), values: ticketType, field: 'maxPerPurchase', invalid: FROM_ZERO, empty: { value: null } },
    { form: 'ticket type', schema: createTicketTypeFormSchema(t), values: ticketType, field: 'maxPerReferenceTicket', invalid: FROM_ONE, empty: { error: 'ticketTypesList.validationDependencyPairRequired' } },
];

describe.each(fields)('$field of a $form', ({ schema, values, field, invalid, empty }) => {
    const parse = (value: unknown) => schema.parse({ ...values, [field]: value });

    it.each(['2,5', '2.5', 2.5, '-1', -1, 'abc', '1e3'])('says that %j is not a whole number', async (typed) => {
        expect((await parse(typed)).errors).toEqual([{ path: field, errors: [invalid] }]);
    });

    it.each(['20', 20, ' 20 '])('accepts %j', async (typed) => {
        const { errors, value } = await parse(typed);

        expect(errors).toEqual([]);
        expect(value).toMatchObject({ [field]: 20 });
    });

    it.each(['', null])('knows that %j is empty', async (typed) => {
        const { errors, value } = await parse(typed);

        if ('error' in empty) {
            expect(errors).toEqual([{ path: field, errors: [empty.error] }]);
        } else {
            expect(value).toMatchObject({ [field]: empty.value });
        }
    });
});
