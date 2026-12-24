<template>
    <q-form @submit.prevent="onFormSubmit">
        <div class="column gap-4">
            <q-input
                ref="slotDepartureTimeInputRef"
                :model-value="modelValue.departureTime"
                outlined
                lazy-rules
                type="time"
                :label="t('templateDaysList.departureTime')"
                :rules="[
                    (val: string) =>
                        !!val || t('templateDaysList.departureTimeRequired'),
                ]"
                @update:model-value="
                    patchModel({ departureTime: String($event ?? '') })
                "
            />

            <q-input
                :model-value="modelValue.capacity"
                outlined
                type="number"
                min="1"
                :label="t('templateDaysList.capacity')"
                :rules="[
                    (val: number) =>
                        (val != null && val >= 1) ||
                        t('templateDaysList.capacityRequired'),
                ]"
                @update:model-value="
                    patchModel({
                        capacity:
                            $event === '' || $event === null
                                ? null
                                : Number($event),
                    })
                "
            />

            <AppBoatTypeSelectField
                :model-value="modelValue.boatTypeId"
                :program-id="programId"
                :label="t('templateDaysList.boatType')"
                :hint="t('templateDaysList.boatTypeHint')"
                @update:model-value="patchModel({ boatTypeId: $event })"
            />

            <AppWaterRouteSelectField
                :model-value="modelValue.waterRouteId"
                :program-id="programId"
                :label="t('templateDaysList.waterRoute')"
                :hint="t('templateDaysList.waterRouteHint')"
                @update:model-value="patchModel({ waterRouteId: $event })"
            />

            <AppTicketSetupFields
                :model-value="modelValue"
                :program-id="programId"
                @update:model-value="patchModel($event)"
            />

            <q-input
                :model-value="modelValue.internalNotes"
                outlined
                type="textarea"
                rows="3"
                :label="t('templateDaysList.internalNotes')"
                :hint="t('templateDaysList.internalNotesHint')"
                :maxlength="2000"
                counter
                @update:model-value="
                    patchModel({ internalNotes: String($event ?? '') })
                "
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
                    :disable="isSavingSlot || isDeletingSlot"
                    @click="emit('delete-request')"
                />
                <q-btn
                    v-close-popup
                    flat
                    :label="t('templateDaysList.cancel')"
                    :disable="isDeletingSlot"
                />
                <q-btn
                    v-if="!editingSlotId"
                    flat
                    color="primary"
                    type="button"
                    :label="t('templateDaysList.addSlot')"
                    :loading="isSavingSlot"
                    :disable="isSavingSlot || isDeletingSlot"
                    @click="emit('submit', true)"
                />
                <q-btn
                    color="primary"
                    type="submit"
                    :label="
                        editingSlotId
                            ? t('templateDaysList.saveSlot')
                            : t('templateDaysList.addSlotAndAnother')
                    "
                    :loading="isSavingSlot"
                    :disable="isSavingSlot || isDeletingSlot"
                />
            </div>
        </div>
    </q-form>
</template>

<script setup lang="ts">
import { nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { SlotFormState } from "../../models/template-day-slots/template-day-slot-form";
import AppBoatTypeSelectField from "../ui/AppBoatTypeSelectField.vue";
import AppTicketSetupFields from "./AppTicketSetupFields.vue";
import AppWaterRouteSelectField from "../organisms/AppWaterRouteSelectField.vue";

const props = defineProps<{
    modelValue: SlotFormState;
    programId: string;
    editingSlotId: string | null;
    isSavingSlot: boolean;
    isDeletingSlot: boolean;
}>();

const emit = defineEmits<{
    "update:modelValue": [value: SlotFormState];
    submit: [closeAfter: boolean];
    "delete-request": [];
}>();

const { t } = useI18n();

function patchModel(partial: Partial<SlotFormState>): void {
    emit("update:modelValue", { ...props.modelValue, ...partial });
}

function onFormSubmit(): void {
    emit("submit", props.editingSlotId != null);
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
