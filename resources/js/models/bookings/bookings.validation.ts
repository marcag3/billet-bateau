import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { createWalkInBookingContactZodSchema } from '../public-booking/public-booking.validation';
import {
    EMAIL_MAX_LENGTH,
    zOptionalTrimmedEmail,
    zOptionalTrimmedPhone,
    zRequiredTrimmedString,
} from '../../validation/zod-fields';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

export function createBookingAdminFormZodSchema(t: Translator) {
    return createWalkInBookingContactZodSchema(t).extend({
        tripId: zRequiredTrimmedString(t('programsControlAdmin.tripRequired')),
        ticketTypeId: zRequiredTrimmedString(t('programsControl.ticketTypeRequired')),
    });
}

export type BookingAdminFormValues = z.infer<
    ReturnType<typeof createBookingAdminFormZodSchema>
>;

export function createBookingAdminFormSchema(t: Translator) {
    return toTypedSchema(createBookingAdminFormZodSchema(t));
}

/**
 * @param savedPhone Gives the phone number that the booking already has.
 */
export function createBookingEditFormZodSchema(t: Translator, savedPhone?: () => string) {
    return z.object({
        tripId: zRequiredTrimmedString(t('programsControlAdmin.tripRequired')),
        contact_name: zRequiredTrimmedString(t('publicBooking.contactNameRequired')),
        contact_email: zOptionalTrimmedEmail(t('publicBooking.contactEmailInvalid'), t('common.tooLong', { max: EMAIL_MAX_LENGTH })),
        contact_phone: zOptionalTrimmedPhone(t('publicBooking.contactPhoneInvalid'), savedPhone),
    });
}

export type BookingEditFormValues = z.infer<
    ReturnType<typeof createBookingEditFormZodSchema>
>;

export function createBookingEditFormSchema(t: Translator, savedPhone?: () => string) {
    return toTypedSchema(createBookingEditFormZodSchema(t, savedPhone));
}

export function createBookingTicketRowZodSchema(t: Translator) {
    return z.object({
        ticketTypeId: zRequiredTrimmedString(t('programsControl.ticketTypeRequired')),
        name: zRequiredTrimmedString(t('programsControl.passengerNameRequired')),
        email: zOptionalTrimmedEmail(t('publicBooking.contactEmailInvalid'), t('common.tooLong', { max: EMAIL_MAX_LENGTH })),
        country: z
            .string()
            .trim()
            .min(1, t('publicBooking.countryRequired'))
            .length(2, t('publicBooking.countryRequired'))
            .regex(/^[A-Za-z]{2}$/, t('publicBooking.countryRequired'))
            .transform((value) => value.toUpperCase()),
    });
}

export type BookingTicketRowValues = z.infer<
    ReturnType<typeof createBookingTicketRowZodSchema>
>;

export function createBookingTicketRowSchema(t: Translator) {
    return toTypedSchema(createBookingTicketRowZodSchema(t));
}
