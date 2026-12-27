<template>
    <AppFormDialog
        ref="dialogRef"
        v-model="dialogModel"
        maximized
        transition-show="slide-up"
        transition-hide="slide-down"
        aria-labelledby="trip-form-title"
        :has-changes="formRef?.hasChanges ?? false"
        :is-saving="isDeleting || (formRef?.isSaving ?? false)"
    >
        <q-card class="column" style="max-width: 42rem; width: 100%; max-height: 100vh">
            <q-card-section class="row items-start pb-0">
                <div class="col">
                    <h2 id="trip-form-title" class="text-h6 m-0">{{ modalTitle }}</h2>
                    <div
                        v-if="modalDescription.length > 0"
                        class="text-body2 text-grey-9 mt-1"
                    >
                        {{ modalDescription }}
                    </div>
                </div>
                <q-btn
                    v-close-popup
                    flat
                    round
                    dense
                    icon="close"
                    :aria-label="t('common.dismiss')"
                />
            </q-card-section>

            <q-card-section class="col scroll">
                <q-banner
                    v-if="showNotFound"
                    class="bg-warning text-dark mb-4"
                    rounded
                >
                    {{ t("tripsList.notFound") }}
                </q-banner>

                <template
                    v-if="
                        !showNotFound &&
                            modalMode === 'edit' &&
                            currentTrip &&
                            tripSwitcherOptions.length > 0
                    "
                >
                    <AppCardSection :label="t('tripsList.quickNavLabel')">
                        <div class="row items-center gap-2 flex-wrap">
                            <div class="col-12 col-sm-auto">
                                <q-btn
                                    flat
                                    round
                                    dense
                                    icon="chevron_left"
                                    :aria-label="t('tripsList.previousTrip')"
                                    :disable="!neighbors.prev"
                                    @click="goPrev"
                                />
                            </div>
                            <q-select
                                class="col-12 col-sm"
                                :model-value="editTripId"
                                :options="tripSwitcherOptions"
                                emit-value
                                map-options
                                dense
                                outlined
                                :label="t('tripsList.scheduledDeparture')"
                                @update:model-value="onSwitchTrip"
                            />
                            <div class="col-12 col-sm-auto">
                                <q-btn
                                    flat
                                    round
                                    dense
                                    icon="chevron_right"
                                    :aria-label="t('tripsList.nextTrip')"
                                    :disable="!neighbors.next"
                                    @click="goNext"
                                />
                            </div>
                            <div
                                v-if="neighbors.total > 0 && neighbors.index >= 0"
                                class="col-12 text-caption text-grey-9"
                            >
                                {{
                                    t("tripsList.positionInList", {
                                        index: neighbors.index + 1,
                                        total: neighbors.total,
                                    })
                                }}
                            </div>
                        </div>
                    </AppCardSection>
                </template>

                <div
                    v-if="
                        !showNotFound &&
                            modalMode === 'edit' &&
                            !currentTrip
                    "
                    class="flex flex-center p-12"
                >
                    <q-spinner color="primary" size="2.5em" />
                </div>

                <AppCardSection
                    v-if="modalMode === 'create'"
                    :label="t('tripsList.addNew')"
                >
                    <AppTripForm
                        ref="formRef"
                        :program-id="programId"
                        :seed="tripCreateSeed"
                        :submit-fn="submitCreateTrip"
                    >
                        <template #actions="{ meta, isSubmitting }">
                            <q-btn
                                color="primary"
                                type="submit"
                                :label="t('tripsList.create')"
                                :loading="isSubmitting"
                                :disable="
                                    !meta.valid ||
                                    isSubmitting ||
                                    programId.length === 0
                                "
                                class="self-start"
                            />
                        </template>
                    </AppTripForm>
                </AppCardSection>

                <AppCardSection
                    v-if="modalMode === 'edit' && currentTrip"
                    :label="t('tripsList.editSection')"
                >
                    <div v-if="areTripsReady" class="row items-center gap-2 mb-4">
                        <AppTripStatusChip :voyage-status="currentVoyage?.status" class="m-0!" data-testid="trip-state" />
                        <q-btn
                            v-if="voyageRoute"
                            flat
                            dense
                            no-caps
                            color="primary"
                            icon="sailing"
                            class="min-h-11!"
                            :label="t('tripsList.openVoyage')"
                            :to="voyageRoute"
                        />
                    </div>
                    <AppTripForm
                        :key="editTripId"
                        ref="formRef"
                        :program-id="programId"
                        :seed="tripFormSeed"
                        :disabled="isDeleting"
                        :submit-fn="submitUpdateTrip"
                    >
                        <template
                            #actions="{ meta, isSubmitting, fieldsDisabled }"
                        >
                            <div class="row gap-2">
                                <q-btn
                                    color="primary"
                                    type="submit"
                                    :label="t('tripsList.saveChanges')"
                                    :loading="isSubmitting"
                                    :disable="!meta.valid || fieldsDisabled"
                                />
                                <q-btn
                                    flat
                                    color="negative"
                                    icon="delete"
                                    :label="t('tripsList.delete')"
                                    :disable="isSubmitting || isDeleting"
                                    @click="confirmDelete"
                                />
                            </div>
                        </template>
                    </AppTripForm>
                </AppCardSection>
            </q-card-section>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import {
    useTripModalUpsert,
    type TripModalBaseRouteName,
} from "../../composables/useTripModalUpsert";
import type { ProgramTrip } from "../../composables/useProgramTrips";
import AppTripStatusChip from "../ui/AppTripStatusChip.vue";
import AppCardSection from "../ui/AppCardSection.vue";
import AppFormDialog from "../molecules/AppFormDialog.vue";
import AppTripForm from "../molecules/AppTripForm.vue";

const props = defineProps<{
    routeName: TripModalBaseRouteName;
    /** All the trips of the program, those outside of its dates too. */
    trips: ProgramTrip[];
    /** Whether they are loaded, with their departures. */
    areTripsReady: boolean;
}>();

const { t } = useI18n();

const dialogRef = useTemplateRef<InstanceType<typeof AppFormDialog>>("dialogRef");
const formRef = useTemplateRef<InstanceType<typeof AppTripForm>>("formRef");

const {
    programId,
    modalMode,
    dialogModel,
    openCreateModal,
    openEditModal,
    editTripId,
    tripCreateSeed,
    tripFormSeed,
    currentTrip,
    currentVoyage,
    voyageRoute,
    neighbors,
    tripSwitcherOptions,
    onSwitchTrip,
    goPrev,
    goNext,
    showNotFound,
    isDeleting,
    submitCreateTrip,
    submitUpdateTrip,
    confirmDelete,
    modalTitle,
    modalDescription,
} = useTripModalUpsert(
    props.routeName,
    () => props.trips,
    () => props.areTripsReady,
    () => dialogRef.value?.confirmDiscard() ?? true,
);

defineExpose({
    openCreateModal,
    openEditModal,
});
</script>
