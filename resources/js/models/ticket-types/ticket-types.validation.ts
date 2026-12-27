import { toTypedSchema } from '@vee-validate/zod';
import { z } from 'zod';
import { parsePriceInput } from '../../utilities/price-input';
import { NAME_MAX_LENGTH, zOptionalWholeNumber, zRequiredName } from '../../validation/zod-fields';

export type Translator = (key: string, named?: Record<string, unknown>) => string;

type TicketTypeFormSchemaOptions = {
    editingTicketTypeId?: string | null;
};

function createTicketTypeFormZodSchema(t: Translator, options: TicketTypeFormSchemaOptions = {}) {
    const editingTicketTypeId = String(options.editingTicketTypeId ?? '').trim();

    return z
        .object({
            title: zRequiredName(t('ticketTypesList.validationTitleRequired'), t('common.tooLong', { max: NAME_MAX_LENGTH })),
            /** As typed, in dollars: `parsePriceInput` gives the cents. */
            price: z
                .string()
                .refine((text) => parsePriceInput(text) !== undefined, t('ticketTypesList.validationPrice')),
            isPayWhatYouCan: z.boolean(),
            minPerPurchase: zOptionalWholeNumber(0, t('common.wholeNumberFromZero')).transform((min) => min ?? 0),
            maxPerPurchase: zOptionalWholeNumber(0, t('common.wholeNumberFromZero')),
            dependsOnTicketTypeId: z.preprocess((v) => {
                if (v === null || v === undefined) {
                    return null;
                }
                const trimmed = String(v).trim();
                return trimmed.length > 0 ? trimmed : null;
            }, z.string().nullable()),
            maxPerReferenceTicket: zOptionalWholeNumber(1, t('common.wholeNumberFromOne')),
        })
        .superRefine((data, ctx) => {
            if (data.maxPerPurchase !== null && data.maxPerPurchase < data.minPerPurchase) {
                ctx.addIssue({
                    code: 'custom',
                    message: t('ticketTypesList.validationMaxGteMin'),
                    path: ['maxPerPurchase'],
                });
            }

            const hasReference = data.dependsOnTicketTypeId !== null;
            const hasMaxPerReference = data.maxPerReferenceTicket !== null;

            if (hasReference !== hasMaxPerReference) {
                ctx.addIssue({
                    code: 'custom',
                    message: t('ticketTypesList.validationDependencyPairRequired'),
                    path: hasReference ? ['maxPerReferenceTicket'] : ['dependsOnTicketTypeId'],
                });
            }

            if (
                hasReference
                && editingTicketTypeId.length > 0
                && data.dependsOnTicketTypeId === editingTicketTypeId
            ) {
                ctx.addIssue({
                    code: 'custom',
                    message: t('ticketTypesList.validationDependencySelfReference'),
                    path: ['dependsOnTicketTypeId'],
                });
            }
        });
}

export type TicketTypeFormValues = z.infer<ReturnType<typeof createTicketTypeFormZodSchema>>;

export function createTicketTypeFormSchema(
    t: Translator,
    options: TicketTypeFormSchemaOptions = {},
) {
    return toTypedSchema(createTicketTypeFormZodSchema(t, options));
}

/**
 * @returns {TicketTypeFormValues}
 */
export function createEmptyTicketTypeFormValues(): TicketTypeFormValues {
    return {
        title: '',
        price: '',
        isPayWhatYouCan: false,
        minPerPurchase: 0,
        maxPerPurchase: null,
        dependsOnTicketTypeId: null,
        maxPerReferenceTicket: null,
    };
}
