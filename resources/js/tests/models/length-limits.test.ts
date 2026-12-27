import type { TypedSchema } from 'vee-validate';
import { describe, expect, it } from 'vitest';
import textLimits from '../../../../tests/Fixtures/text-limits.json';
import { createForgotPasswordFormSchema, createLoginFormSchema, createSetupFormSchema } from '../../models/auth.validation';
import { createBoatTypeFormSchema } from '../../models/boat-types/boat-types.validation';
import { createBoatCreateFormSchema } from '../../models/boats/boats.validation';
import {
    createBookingAdminFormSchema,
    createBookingEditFormSchema,
    createBookingTicketRowSchema,
} from '../../models/bookings/bookings.validation';
import { createGuideFormSchema } from '../../models/guides/guides.validation';
import { createProductUpsertFormSchema } from '../../models/products/products.validation';
import { createProfileFormSchema } from '../../models/profile.validation';
import { createProgramCreateFormSchema, createProgramEditFormSchema } from '../../models/programs/programs.validation';
import {
    createPublicBookingContactFormSchema,
    createPublicBookingEmailFormSchema,
    createWalkInBookingContactFormSchema,
} from '../../models/public-booking/public-booking.validation';
import { createTemplateDayFormSchema } from '../../models/template-days/template-days.validation';
import { createTicketTypeFormSchema } from '../../models/ticket-types/ticket-types.validation';
import { createWaterRouteFormSchema } from '../../models/water-routes/water-routes.validation';
import { setLocale, translate } from '../../utilities/i18n';

type FormField = { form: string; schema: () => TypedSchema; field: string };

const formsByColumn: Record<string, FormField[]> = {
    'programs.name': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'name' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'name' },
    ],
    'programs.description': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'description' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'description' },
    ],
    'programs.email_signature': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'emailSignature' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'emailSignature' },
    ],
    'programs.slug': [{ form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'slug' }],
    'programs.line_1': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'address.line_1' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'address.line_1' },
    ],
    'programs.line_2': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'address.line_2' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'address.line_2' },
    ],
    'programs.city': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'address.city' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'address.city' },
    ],
    'programs.postal_code': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'address.postal_code' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'address.postal_code' },
    ],
    'programs.country': [
        { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'address.country' },
        { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'address.country' },
    ],
    'boats.name': [{ form: 'boat', schema: () => createBoatCreateFormSchema(translate), field: 'name' }],
    'boat_types.name': [{ form: 'boat type', schema: () => createBoatTypeFormSchema(translate), field: 'name' }],
    'products.name': [{ form: 'product', schema: () => createProductUpsertFormSchema(translate), field: 'name' }],
    'products.description': [{ form: 'product', schema: () => createProductUpsertFormSchema(translate), field: 'description' }],
    'water_routes.name': [{ form: 'route', schema: () => createWaterRouteFormSchema(translate), field: 'name' }],
    'ticket_types.title': [{ form: 'ticket type', schema: () => createTicketTypeFormSchema(translate), field: 'title' }],
    'template_days.name': [{ form: 'template day', schema: () => createTemplateDayFormSchema(translate), field: 'name' }],
    'guides.name': [{ form: 'guide', schema: () => createGuideFormSchema(translate), field: 'name' }],
    'bookings.contact_name': [
        { form: 'new booking', schema: () => createBookingAdminFormSchema(translate), field: 'contact_name' },
        { form: 'booking', schema: () => createBookingEditFormSchema(translate), field: 'contact_name' },
        { form: 'walk-in booking', schema: () => createWalkInBookingContactFormSchema(translate), field: 'contact_name' },
    ],
    'booking_tickets.name': [{ form: 'ticket', schema: () => createBookingTicketRowSchema(translate), field: 'name' }],
};

const texts = textLimits.cases.flatMap(({ type, column, max }) =>
    (formsByColumn[`${type}.${column}`] ?? []).map((form) => ({ ...form, max })),
);
const emails = [
    { form: 'booking', schema: () => createBookingEditFormSchema(translate), field: 'contact_email', max: 255 },
    { form: 'ticket', schema: () => createBookingTicketRowSchema(translate), field: 'email', max: 255 },
    { form: 'walk-in booking', schema: () => createWalkInBookingContactFormSchema(translate), field: 'contact_email', max: 255 },
    { form: 'online booking', schema: () => createPublicBookingContactFormSchema(translate), field: 'contact_email', max: 255 },
    { form: 'booking on hold', schema: () => createPublicBookingEmailFormSchema(translate), field: 'contact_email', max: 255 },
    { form: 'profile', schema: () => createProfileFormSchema(translate, () => false), field: 'email', max: 255 },
    { form: 'first installation', schema: () => createSetupFormSchema(translate), field: 'email', max: 255 },
    { form: 'sign-in', schema: () => createLoginFormSchema(translate), field: 'email', max: 255 },
    { form: 'request for a link', schema: () => createForgotPasswordFormSchema(translate), field: 'email', max: 255 },
];

/** A valid address of this length. */
const text = (length: number): string => 'a@example.com'.padStart(length, 'a');

it('knows a form for each text that the server limits', () => {
    expect(Object.keys(formsByColumn)).toEqual(textLimits.cases.map(({ type, column }) => `${type}.${column}`));
});

describe.each([...texts, ...emails])('$field of a $form', ({ schema, field, max }) => {
    const errorsOf = async (value: string) => {
        const values = field.split('.').reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);
        return (await schema().parse(values)).errors.find(({ path }) => path === field)?.errors;
    };

    it.each([
        ['fr', `Trop long : ${max} caractères au maximum.`],
        ['en', `Too long: at most ${max} characters.`],
    ])('gives its limit in the language of the app: %s', async (locale, message) => {
        setLocale(locale);

        expect(await errorsOf(text(max + 1))).toEqual([message]);
        expect(await errorsOf(` ${text(max)} `)).toBeUndefined();
    });
});
