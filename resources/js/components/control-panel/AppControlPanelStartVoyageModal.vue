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
import { useFollowedRow } from '../../composables/useSavedValues';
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
    /** The planned ones, as they are now. Null when they could not load: nobody chooses then, and they stay as they are. */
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
    /** What staff changed. Null leaves the planned ones as they are, with those that another device just added. */
    confirm: [payload: { boatIds: string[] | null; guideIds: string[] | null }];
}>();

const { t } = useI18n();

const selectedBoatIds = ref<string[]>([]);
const selectedGuideIds = ref<string[]>([]);
/** Each opening starts from the plan again. */
const openings = ref(0);
const { hasChanges, changesOf } = useFollowedRow(
    () => ({
        id: String(openings.value),
        values: { boatIds: props.initialBoatIds ?? [], guideIds: props.initialGuideIds ?? [] },
    }),
    {
        read: (field) => (field === 'boatIds' ? selectedBoatIds.value : selectedGuideIds.value),
        write: (values, kept) => {
            selectedBoatIds.value = [...(kept.boatIds ?? values.boatIds)];
            selectedGuideIds.value = [...(kept.guideIds ?? values.guideIds)];
        },
        isSaving: computed(() => props.submitting),
    },
    {
        asSaved: { boatIds: inAnyOrder, guideIds: inAnyOrder },
        isLocked: (field) => (field === 'boatIds' ? props.initialBoatIds : props.initialGuideIds) === null,
    },
);

const wasSubmitted = ref(false);
const { noBoatNotice, boatsBlock } = useDepartureBoats(() => props.initialBoatIds && selectedBoatIds.value, () => props.boatOptions);
const boatsError = computed((): string | null => (wasSubmitted.value ? boatsBlock.value : null));

watch(
    () => props.open,
    (isOpen) => {
        if (isOpen) {
            openings.value += 1;
            wasSubmitted.value = false;
        }
    },
);

function onSubmit(): void {
    // Enter in a field does not go through the button.
    if (props.isLoading) {
        return;
    }
    wasSubmitted.value = true;
    if (boatsError.value === null) {
        const changes = changesOf({ boatIds: selectedBoatIds.value, guideIds: selectedGuideIds.value });
        emit('confirm', { boatIds: changes.boatIds ?? null, guideIds: changes.guideIds ?? null });
    }
}

function onDialogUpdate(value: boolean): void {
    emit('update:open', value);
}
</script>
