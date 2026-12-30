<template>
    <AppFormDialog :model-value="open" aria-labelledby="start-voyage-title" @update:model-value="onDialogUpdate">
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

            <AppForm :has-changes="hasChanges" :is-saving="submitting" @submit="onSubmit">
                <!-- Quasar keeps room for an error under the boats, so a small gap is enough. -->
                <q-card-section class="column gap-1">
                    <AppMultiSelect
                        v-model="selectedBoatIds"
                        :options="initialBoatIds && boatOptions"
                        :missing-label="t('programsControl.boatNotFound')"
                        :label="t('programsControl.selectBoats')"
                        :disable="initialBoatIds === null"
                        :error="boatsError !== null"
                        :error-message="boatsError ?? ''"
                    />
                    <AppMultiSelect
                        v-model="selectedGuideIds"
                        :options="initialGuideIds && guideOptions"
                        :missing-label="t('programsControl.guideNotFound')"
                        :label="t('programsControl.selectGuides')"
                        :disable="initialGuideIds === null"
                    />
                    <AppAlertBanner v-if="noBoatNotice !== null" role="status">{{ noBoatNotice }}</AppAlertBanner>
                </q-card-section>

                <q-card-actions align="right">
                    <q-btn v-close-popup flat no-caps :label="t('common.cancel')" />
                    <AppSubmitButton
                        no-caps
                        :label="t('programsControl.confirmDepart')"
                        :loading="submitting || isLoading"
                    />
                </q-card-actions>
            </AppForm>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDepartureBoats } from '../../composables/useDepartureBoats';
import { useFormBaseline } from '../../composables/useFormBaseline';
import type { SelectOption } from '../../composables/useSelectChoices';
import { inAnyOrder } from '../../utilities/in-any-order';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import AppMultiSelect from '../molecules/AppMultiSelect.vue';
import AppAlertBanner from '../ui/AppAlertBanner.vue';
import AppForm from '../ui/AppForm.vue';
import AppSubmitButton from '../ui/AppSubmitButton.vue';

const props = defineProps<{
    open: boolean;
    /** Null while they load. */
    boatOptions: SelectOption[] | null;
    guideOptions: SelectOption[] | null;
    /** The planned ones. Null when they could not load: nobody chooses then, and they stay as they are. */
    initialBoatIds: string[] | null;
    initialGuideIds: string[] | null;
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
    confirm: [payload: { boatIds: string[] | null; guideIds: string[] | null }];
}>();

const { t } = useI18n();

const selectedBoatIds = ref<string[]>([]);
const selectedGuideIds = ref<string[]>([]);
const { hasChanges, markUnchanged } = useFormBaseline(() => [
    inAnyOrder(selectedBoatIds.value),
    inAnyOrder(selectedGuideIds.value),
]);

const wasSubmitted = ref(false);
const { noBoatNotice, boatsBlock } = useDepartureBoats(() => props.initialBoatIds && selectedBoatIds.value, () => props.boatOptions);
const boatsError = computed((): string | null => (wasSubmitted.value ? boatsBlock.value : null));

watch(
    () => props.open,
    (isOpen) => {
        if (!isOpen) {
            return;
        }
        selectedBoatIds.value = [...(props.initialBoatIds ?? [])];
        selectedGuideIds.value = [...(props.initialGuideIds ?? [])];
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
    if (boatsError.value === null) {
        emit('confirm', {
            boatIds: props.initialBoatIds && selectedBoatIds.value,
            guideIds: props.initialGuideIds && selectedGuideIds.value,
        });
    }
}

function onDialogUpdate(value: boolean): void {
    emit('update:open', value);
}
</script>
