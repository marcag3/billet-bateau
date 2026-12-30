<template>
    <AppForm :has-changes="hasChanges" :is-saving="isSavingSlot || isDeletingSlot" @submit="emit('submit', editingSlotId !== null)">
        <div class="column gap-4">
            <q-input
                ref="slotDepartureTimeInputRef"
                :model-value="modelValue.departureTime"
                outlined
                lazy-rules
                type="time"
                :label="t('templateDaysList.departureTime')"
                :hint="endHint"
                :rules="[
                    (val: string) =>
                        !!val || t('templateDaysList.departureTimeRequired'),
                ]"
                @update:model-value="
                    patchModel({ departureTime: String($event ?? '') })
                "
            />

            <AppAlertBanner v-if="products?.length === 0" class="mb-0!">
                {{ t("templateDaysList.noProducts") }}
                <template #action>
                    <q-btn flat no-caps color="primary" class="min-h-11!" :label="t('templateDaysList.goToProducts')"
                        :to="{ name: 'products.list', params: { programId } }" />
                </template>
            </AppAlertBanner>
            <template v-else>
                <AppAlertBanner v-if="editingSlotId && modelValue.productId === null" class="mb-0!">
                    {{ t("templateDaysList.productMissingNotice") }}
                    <div v-if="formerDetails">
                        {{ t("templateDaysList.productMissingDetails", { value: formerDetails }) }}
                    </div>
                </AppAlertBanner>
                <div>
                    <AppProductSelectField
                        :model-value="modelValue.productId"
                        :program-id="programId"
                        :label="t('templateDaysList.product')"
                        v-bind="productFieldProps"
                        @update:model-value="patchModel({ productId: $event })"
                    />
                    <div v-if="product" class="text-caption text-grey-9 px-3" data-testid="product-details">
                        {{ shapeDetails(product) }}
                    </div>
                </div>
            </template>

            <AppTicketSetupFields
                :model-value="modelValue"
                :saved="savedTicketSetup"
                :program-id="programId"
                @update:model-value="patchModel($event)"
            />

            <AppLimitedInput
                :model-value="modelValue.internalNotes"
                outlined
                type="textarea"
                rows="3"
                :label="t('templateDaysList.internalNotes')"
                :hint="t('templateDaysList.internalNotesHint')"
                :max-length="INTERNAL_NOTES_MAX_LENGTH"
                :saved-text="savedInternalNotes"
                @update:model-value="patchModel({ internalNotes: $event })"
            />

            <div class="row gap-2 items-center justify-end full-width">
                <q-btn
                    v-if="editingSlotId"
                    class="q-mr-auto"
                    flat
                    no-caps
                    color="negative"
                    :label="t('templateDaysList.deleteSlot')"
                    :loading="isDeletingSlot"
                    :disable="isSavingSlot"
                    @click="emit('delete-request')"
                />
                <q-btn
                    v-close-popup
                    flat
                    :label="t('templateDaysList.cancel')"
                    :disable="isDeletingSlot"
                />
                <AppSubmitButton
                    v-if="!editingSlotId"
                    flat
                    :label="t('templateDaysList.addSlot')"
                    :loading="isSavingSlot"
                    :disable="isDeletingSlot"
                    :send-with="() => emit('submit', true)"
                />
                <AppSubmitButton
                    :label="
                        editingSlotId
                            ? t('templateDaysList.saveSlot')
                            : t('templateDaysList.addSlotAndAnother')
                    "
                    :loading="isSavingSlot"
                    :disable="isDeletingSlot"
                />
            </div>
        </div>
    </AppForm>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
    INTERNAL_NOTES_MAX_LENGTH,
    type SlotFormState,
    type TicketSetupFormState,
} from "../../models/template-day-slots/template-day-slot-form";
import { useLaterDayEndHint } from "../../composables/useLaterDayEndHint";
import { useProgramProductDetails } from "../../composables/useProgramProductDetails";
import { slotProduct } from "../../utilities/template-day-slot";
import AppProductSelectField from "../organisms/AppProductSelectField.vue";
import AppAlertBanner from "../ui/AppAlertBanner.vue";
import AppForm from "../ui/AppForm.vue";
import AppLimitedInput from "../ui/AppLimitedInput.vue";
import AppSubmitButton from "../ui/AppSubmitButton.vue";
import AppTicketSetupFields from "./AppTicketSetupFields.vue";

const props = defineProps<{
    modelValue: SlotFormState;
    hasChanges: boolean;
    /** Null for a new slot. */
    savedTicketSetup: TicketSetupFormState | null;
    savedInternalNotes: string;
    programId: string;
    editingSlotId: string | null;
    /** Its capacity, boat type and route when it was saved, to choose a product again. */
    formerDetails: string;
    isSavingSlot: boolean;
    isDeletingSlot: boolean;
}>();

const emit = defineEmits<{
    "update:modelValue": [value: SlotFormState];
    submit: [closeAfter: boolean];
    "delete-request": [];
}>();

const { t } = useI18n();

const { products, shapeDetails } = useProgramProductDetails(() => props.programId);
const product = computed(() =>
    products.value === null ? undefined : slotProduct({ product_id: props.modelValue.productId }, products.value),
);

const endHint = useLaterDayEndHint(
    () => props.programId,
    // A slot has no date: any day whose clock does not change will do.
    () => ({
        date: "2000-01-01",
        time: props.modelValue.departureTime,
        timezone: "UTC",
        productId: props.modelValue.productId,
    }),
);

const productFieldProps = {
    hideBottomSpace: true,
    lazyRules: true,
    rules: [(value: string | null) => value !== null || t("templateDaysList.productRequired")],
};

function patchModel(partial: Partial<SlotFormState>): void {
    emit("update:modelValue", { ...props.modelValue, ...partial });
}

const slotDepartureTimeInputRef = ref<{
    focus: () => void;
    resetValidation: () => void;
} | null>(null);

function prepareAddModeFocus(): void {
    void nextTick(() => {
        slotDepartureTimeInputRef.value?.resetValidation();
        slotDepartureTimeInputRef.value?.focus();
    });
}

defineExpose({
    prepareAddModeFocus,
});
</script>
