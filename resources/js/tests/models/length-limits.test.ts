import type { TypedSchema } from 'vee-validate';
import { describe, expect, it } from 'vitest';
import { createBookingEditFormSchema, createBookingTicketRowSchema } from '../../models/bookings/bookings.validation';
import { createProgramCreateFormSchema, createProgramEditFormSchema } from '../../models/programs/programs.validation';
import { createWalkInBookingContactFormSchema } from '../../models/public-booking/public-booking.validation';
import { setLocale, translate } from '../../utilities/i18n';

const forms: { form: string; schema: () => TypedSchema; field: string; max: number }[] = [
    { form: 'new program', schema: () => createProgramCreateFormSchema(translate), field: 'emailSignature', max: 1000 },
    { form: 'program', schema: () => createProgramEditFormSchema(translate), field: 'emailSignature', max: 1000 },
    { form: 'booking', schema: () => createBookingEditFormSchema(translate), field: 'contact_email', max: 255 },
    { form: 'ticket', schema: () => createBookingTicketRowSchema(translate), field: 'email', max: 255 },
    { form: 'walk-in booking', schema: () => createWalkInBookingContactFormSchema(translate), field: 'contact_email', max: 255 },
];

/** A valid address of this length. */
const text = (length: number): string => 'a@example.com'.padStart(length, 'a');

describe.each(forms)('$field of a $form', ({ schema, field, max }) => {
    const errorsOf = async (value: string) =>
        (await schema().parse({ [field]: value })).errors.find(({ path }) => path === field)?.errors;

    it.each([
        ['fr', `Trop long : ${max} caractères au maximum.`],
        ['en', `Too long: at most ${max} characters.`],
    ])('gives its limit in the language of the app: %s', async (locale, message) => {
        setLocale(locale);

        expect(await errorsOf(text(max + 1))).toEqual([message]);
        expect(await errorsOf(text(max))).toBeUndefined();
    });
});
