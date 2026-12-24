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

            <q-card-section class="column gap-4">
                <q-select
                    v-model="selectedBoatIds"
                    :options="boatOptions"
                    :label="t('programsControl.selectBoats')"
                    multiple
                    use-chips
                    emit-value
                    map-options
                    option-value="value"
                    option-label="label"
                />
                <q-select
                    v-model="selectedGuideIds"
                    :options="guideOptions"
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
                    :label="t('programsControl.confirmDepart')"
                    :loading="submitting"
                    @click="emit('confirm', { boatIds: selectedBoatIds, guideIds: selectedGuideIds })"
                />
            </q-card-actions>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useFormBaseline } from '../../composables/useFormBaseline';
import AppFormDialog from '../molecules/AppFormDialog.vue';

export type ControlPanelSelectOption = {
    label: string;
    value: string;
};

const props = defineProps<{
    open: boolean;
    boatOptions: ControlPanelSelectOption[];
    guideOptions: ControlPanelSelectOption[];
    initialBoatIds: string[];
    initialGuideIds: string[];
    /** The time of the trip and the planned one, only when they differ. */
    departureTimes: string[];
    boardedCount: number;
    bookedCount: number;
    submitting?: boolean;
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    confirm: [payload: { boatIds: string[]; guideIds: string[] }];
}>();

const { t } = useI18n();

const selectedBoatIds = ref<string[]>([]);
const selectedGuideIds = ref<string[]>([]);
const { hasChanges, markUnchanged } = useFormBaseline(() => [selectedBoatIds.value, selectedGuideIds.value]);

watch(
    () => props.open,
    (isOpen) => {
        if (!isOpen) {
            return;
        }
        selectedBoatIds.value = [...props.initialBoatIds];
        selectedGuideIds.value = [...props.initialGuideIds];
        markUnchanged();
    },
);

function onDialogUpdate(value: boolean): void {
    emit('update:open', value);
}
</script>
