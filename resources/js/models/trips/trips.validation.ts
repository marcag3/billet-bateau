import { isValid } from 'ulid';
import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { composeLocalDatetimeFromParts } from '../../utilities/datetime-input';
import { isValidCalendarDateYmd } from '../../utilities/program-timezone-datetime';
import { ticketSetupErrors, type TicketSetupFormState } from '../template-day-slots/template-day-slot-form';
import { isValidTimeHm } from '../../utilities/trip-departure-query';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

function buildTripUpsertZodSchema(t: Translator, savedTicketSetup?: () => TicketSetupFormState | undefined) {
    return z
        .object({
            scheduledDepartureDate: z
                .string()
                .trim()
                .min(1, t('tripsList.scheduledDepartureDateRequired'))
                .refine((s) => isValidCalendarDateYmd(s), t('tripsList.scheduledDepartureInvalid')),
            scheduledDepartureTime: z
                .string()
                .trim()
                .min(1, t('tripsList.scheduledDepartureTimeRequired'))
                .refine((s) => isValidTimeHm(s), t('tripsList.scheduledDepartureInvalid')),
            productId: z.preprocess(
                (v) => String(v ?? ''),
                z.string().refine((id) => isValid(id), t('tripsList.productRequired')),
            ),
            /** Its fields give the right types: only their values are checked. */
            ticketSetup: z
                .custom<TicketSetupFormState>((value) => value != null)
                .superRefine((ticketSetup, ctx) => {
                    for (const [field, error] of Object.entries(
                        ticketSetupErrors(ticketSetup, t, savedTicketSetup?.()),
                    )) {
                        ctx.addIssue({ code: z.ZodIssueCode.custom, message: error, path: [field] });
                    }
                }),
        })
        .superRefine((data, ctx) => {
            const composed = composeLocalDatetimeFromParts(
                data.scheduledDepartureDate,
                data.scheduledDepartureTime,
            );
            if (Number.isNaN(Date.parse(composed))) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: t('tripsList.scheduledDepartureInvalid'),
                    path: ['scheduledDepartureTime'],
                });
            }
        });
}

export type TripUpsertFormValues = z.infer<ReturnType<typeof buildTripUpsertZodSchema>>;

/** Exposed for unit tests (same shape as the vee-validate schema). */
export function buildTripUpsertZodSchemaForTests(t: Translator) {
    return buildTripUpsertZodSchema(t);
}

export function createTripUpsertFormSchema(t: Translator, savedTicketSetup?: () => TicketSetupFormState | undefined) {
    return toTypedSchema(buildTripUpsertZodSchema(t, savedTicketSetup));
}
