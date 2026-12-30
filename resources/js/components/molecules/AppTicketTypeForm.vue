<template>
    <AppForm :has-changes="hasChanges" @submit="submit">
        <div class="column gap-4">
            <q-input
                v-model="title"
                v-bind="titleProps"
                outlined
                dense
                :label="t('ticketTypesList.typeTitle')"
                :disable="fieldsDisabled"
            />
            <q-input
                v-model="price"
                v-bind="{ ...priceProps, inputmode: 'decimal' }"
                outlined
                dense
                :prefix="dollarSignFirst ? '$' : undefined"
                :suffix="dollarSignFirst ? undefined : '$'"
                :label="t('ticketTypesList.price')"
                :hint="t('ticketTypesList.priceHint')"
                :disable="fieldsDisabled"
            />
            <q-toggle
                v-model="isPayWhatYouCan"
                :label="t('ticketTypesList.payWhatYouCan')"
                :disable="fieldsDisabled"
            />
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                    <AppWholeNumberField
                        v-model="minPerPurchase"
                        v-bind="minPerPurchaseProps"
                        outlined
                        dense
                        :label="t('ticketTypesList.minPerPurchase')"
                        :disable="fieldsDisabled"
                    />
                </div>
                <div>
                    <AppWholeNumberField
                        v-model="maxPerPurchase"
                        v-bind="maxPerPurchaseProps"
                        outlined
                        dense
                        :label="t('ticketTypesList.maxPerPurchase')"
                        :disable="fieldsDisabled"
                    />
                </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                    <AppSingleSelect
                        v-model="dependsOnTicketTypeId"
                        v-bind="dependsOnTicketTypeIdProps"
                        dense
                        clearable
                        :options="referenceTicketTypeOptions"
                        :missing-label="t('programsControl.ticketTypeNotFound')"
                        :label="t('ticketTypesList.dependsOnTicketType')"
                        :hint="t('ticketTypesList.dependsOnTicketTypeHint')"
                        :disable="fieldsDisabled"
                    />
                </div>
                <div>
                    <AppWholeNumberField
                        v-model="maxPerReferenceTicket"
                        v-bind="maxPerReferenceTicketProps"
                        outlined
                        dense
                        :label="t('ticketTypesList.maxPerReferenceTicket')"
                        :hint="t('ticketTypesList.maxPerReferenceTicketHint')"
                        :disable="fieldsDisabled"
                    />
                </div>
            </div>
            <slot
                name="actions"
                :is-submitting="isSubmitting"
                :fields-disabled="fieldsDisabled"
            />
        </div>
    </AppForm>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
    createEmptyTicketTypeFormValues,
    createTicketTypeFormSchema,
    type TicketTypeFormValues,
} from "../../models/ticket-types/ticket-types.validation";
import type { SelectOption } from "../../composables/useSelectChoices";
import { useSavedValues } from "../../composables/useSavedValues";
import { parsePriceInput } from "../../utilities/price-input";
import type { FormChanges } from "../../utilities/form-changes";
import { createQuasarFieldBinder } from "../../validation/quasar-vee-fields";
import AppForm from "../ui/AppForm.vue";
import AppSingleSelect from "./AppSingleSelect.vue";
import AppWholeNumberField from "../ui/AppWholeNumberField.vue";

const props = defineProps<{
    /**
     * When set, merges into form values (edit prefill).
     * When null, form resets to empty defaults.
     */
    seed: Partial<TicketTypeFormValues> | null;
    /** Disables fields while submitting or external busy state. */
    disabled?: boolean;
    /** Ticket types available as dependency references (same program). Null while they load. */
    referenceTicketTypeOptions: SelectOption[] | null;
    /** Current ticket type id when editing (excluded from reference options). */
    editingTicketTypeId?: string;
    /** `changes` is for a saved row, which may have changed since. */
    submitFn: (values: TicketTypeFormValues, changes: FormChanges<TicketTypeFormValues>) => Promise<void>;
}>();

const { t, locale } = useI18n();

const dollarSignFirst = computed(() => !locale.value.startsWith("fr"));

const ticketTypeFormSchema = computed(() =>
    createTicketTypeFormSchema(t, {
        editingTicketTypeId: props.editingTicketTypeId ?? null,
        saved: () => props.seed,
    }),
);
const form = useForm<TicketTypeFormValues>({
    validationSchema: ticketTypeFormSchema,
    initialValues: createEmptyTicketTypeFormValues(),
});
const { handleSubmit, defineField, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);
const [title, titleProps] = quasarField("title");
const [price, priceProps] = quasarField("price");
const [isPayWhatYouCan] = quasarField("isPayWhatYouCan");
const [minPerPurchase, minPerPurchaseProps] = quasarField("minPerPurchase");
const [maxPerPurchase, maxPerPurchaseProps] = quasarField("maxPerPurchase");
const [dependsOnTicketTypeId, dependsOnTicketTypeIdProps] = quasarField("dependsOnTicketTypeId");
const [maxPerReferenceTicket, maxPerReferenceTicketProps] = quasarField("maxPerReferenceTicket");

const fieldsDisabled = computed(
    () => Boolean(props.disabled) || isSubmitting.value,
);

const { hasChanges, changesOf } = useSavedValues(
    form,
    () => ({
        id: props.editingTicketTypeId ?? "",
        values: { ...createEmptyTicketTypeFormValues(), ...props.seed },
    }),
    {
        asSaved: {
            // A text that is not a price stays a change: the form refuses it.
            price: (text) => {
                const cents = parsePriceInput(text);
                return cents === undefined ? text : cents;
            },
            minPerPurchase: (min: number | null) => min ?? 0,
        },
    },
);

const submit = handleSubmit((values) => props.submitFn(values, changesOf(values)));
</script>
