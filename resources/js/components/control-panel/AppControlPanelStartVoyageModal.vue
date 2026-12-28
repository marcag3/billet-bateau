<template>
    <AppFormDialog :model-value="open" aria-labelledby="start-voyage-title" :has-changes="hasChanges"
        :is-saving="submitting" @update:model-value="onDialogUpdate">
        <q-card style="min-width: 320px; max-width: 480px">
            <q-card-section>
                <h2 id="start-voyage-title" class="text-h6 m-0">{{ t('programsControl.startDepartTitle') }}</h2>
            </q-card-section>

            <q-card-section class="text-body2">
                <div v-for="time in departureTimes" :key="time" class="text-weight-medium">{{ time }}</div>
                {{
                    t('programsControl.startDepartBoardedSummary', {
                        boarded: boardedCount,
                        booked: bookedCount,
                    })
                }}
            </q-card-section>

            <q-form ref="formRef" @submit="onSubmit">
                <!-- Quasar keeps room for an error under the boats, so a small gap is enough. -->
                <q-card-section class="column gap-1">
                    <q-select
                        v-model="selectedBoatIds"
                        :options="boatOptions ?? []"
                        :loading="boatOptions === null"
                        :label="t('programsControl.selectBoats')"
                        :error="isBoatMissing"
                        :error-message="t('programsControl.boatsRequired')"
                        multiple
                        use-chips
                        emit-value
                        map-options
                        option-value="value"
                        option-label="label"
                    />
                    <q-select
                        v-model="selectedGuideIds"
                        :options="guideOptions ?? []"
                        :loading="guideOptions === null"
                        :label="t('programsControl.selectGuides')"
                        multiple
                        use-chips
                        emit-value
                        map-options
                        option-value="value"
                        option-label="label"
                    />
                </q-card-section>

                <q-card-actions align="right">
                    <q-btn v-close-popup flat no-caps :label="t('common.cancel')" />
                    <q-btn
                        color="primary"
                        no-caps
                        type="submit"
                        :label="t('programsControl.confirmDepart')"
                        :loading="submitting || isLoading"
                    />
                </q-card-actions>
            </q-form>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import type { QForm } from 'quasar';
import { computed, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormBaseline } from '../../composables/useFormBaseline';
import { focusFirstInvalidField } from '../../validation/focus-first-invalid-field';
import AppFormDialog from '../molecules/AppFormDialog.vue';

export type ControlPanelSelectOption = {
    label: string;
    value: string;
};

const props = defineProps<{
    open: boolean;
    /** Null while they load. */
    boatOptions: ControlPanelSelectOption[] | null;
    guideOptions: ControlPanelSelectOption[] | null;
    initialBoatIds: string[];
    initialGuideIds: string[];
    /** The time of the trip and the planned one, only when they differ. */
    departureTimes: string[];
    boardedCount: number;
    bookedCount: number;
    submitting?: boolean;
    /** What a departure has to ask is not known yet: the button waits, but the dialog may close. */
    isLoading: boolean;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    confirm: [payload: { boatIds: string[]; guideIds: string[] }];
}>();

const { t } = useI18n();

const selectedBoatIds = ref<string[]>([]);
const selectedGuideIds = ref<string[]>([]);
const { hasChanges, markUnchanged } = useFormBaseline(() => [selectedBoatIds.value, selectedGuideIds.value]);

const formRef = useTemplateRef<QForm>('formRef');
const wasSubmitted = ref(false);
const isBoatMissing = computed(() => wasSubmitted.value && selectedBoatIds.value.length === 0);

watch(
    () => props.open,
    (isOpen) => {
        if (!isOpen) {
            return;
        }
        selectedBoatIds.value = [...props.initialBoatIds];
        selectedGuideIds.value = [...props.initialGuideIds];
        wasSubmitted.value = false;
        markUnchanged();
    },
);

function onSubmit(): void {
    // Enter in a field does not go through the button.
    if (props.isLoading) {
        return;
    }
    wasSubmitted.value = true;
    if (isBoatMissing.value) {
        void focusFirstInvalidField(formRef.value);
        return;
    }
    emit('confirm', { boatIds: selectedBoatIds.value, guideIds: selectedGuideIds.value });
}

function onDialogUpdate(value: boolean): void {
    emit('update:open', value);
}
</script>
