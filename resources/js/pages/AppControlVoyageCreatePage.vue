<template>
    <AppEntityCreatePageLayout
        :title="t('programsControlAdmin.createVoyageTitle')"
        :back-to="backTo"
        :back-label="t('programsControlAdmin.backToVoyages')"
    >
        <AppCardSection :label="t('programsControlAdmin.voyageDetails')">
            <AppForm @submit="submit">
                <div class="column no-wrap gap-4">
                    <q-select
                        v-model="tripId"
                        v-bind="tripIdProps"
                        outlined
                        emit-value
                        map-options
                        :options="tripOptions ?? []"
                        :loading="tripOptions === null"
                        :label="t('programsControlAdmin.trip')"
                        :disable="isSubmitting"
                    />
                    <q-select
                        v-model="waterRouteId"
                        v-bind="waterRouteIdProps"
                        outlined
                        emit-value
                        map-options
                        :options="waterRouteOptions ?? []"
                        :loading="waterRouteOptions === null"
                        :label="t('programsControlAdmin.waterRoute')"
                        :disable="isSubmitting"
                    />
                    <q-select
                        v-model="boatIds"
                        outlined
                        multiple
                        use-chips
                        emit-value
                        map-options
                        :options="boatOptions ?? []"
                        :loading="boatOptions === null"
                        :label="t('programsControl.selectBoats')"
                        :disable="isSubmitting"
                    />
                    <q-select
                        v-model="guideIds"
                        outlined
                        multiple
                        use-chips
                        emit-value
                        map-options
                        :options="guideOptions ?? []"
                        :loading="guideOptions === null"
                        :label="t('programsControl.selectGuides')"
                        :disable="isSubmitting"
                    />
                    <AppSubmitButton
                        :label="t('programsControlAdmin.createVoyage')"
                        class="self-start"
                    />
                </div>
            </AppForm>
        </AppCardSection>
    </AppEntityCreatePageLayout>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate';
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
    createVoyageAdminFormSchema,
    type VoyageAdminFormValues,
} from '../models/voyages/voyages.validation';
import { createQuasarFieldBinder } from '../validation/quasar-vee-fields';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { liveQueryRows } from '../powersync/live-query-casts';
import { useControlVoyageAdminOps } from '../composables/useControlVoyageAdminOps';
import { useProgramBoats } from '../composables/useProgramBoats';
import { useProgramGuides } from '../composables/useProgramGuides';
import { useProgramTripSelectOptions } from '../composables/useProgramTripSelectOptions';
import { useProgramWaterRoutes } from '../composables/useProgramWaterRoutes';
import { useOnWaterVoyages } from '../composables/useOnWaterVoyages';
import { useChangeAnnouncement } from '../composables/useChangeAnnouncement';
import { controlContextNamedRoute } from '../utilities/control-context-route';
import AppEntityCreatePageLayout from '../layouts/AppEntityCreatePageLayout.vue';
import AppCardSection from '../components/ui/AppCardSection.vue';
import AppForm from '../components/ui/AppForm.vue';
import AppSubmitButton from '../components/ui/AppSubmitButton.vue';

const powersync = getAppPowerSyncContext();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { createVoyage } = useControlVoyageAdminOps();
const { saveAndAnnounce } = useChangeAnnouncement();

const programId = computed(() => String(route.params.programId ?? '').trim());

const backTo = computed(() => controlContextNamedRoute(route, 'control.voyages.list'));

const schema = createVoyageAdminFormSchema(t);
const { handleSubmit, defineField, isSubmitting, setFieldValue } =
    useForm<VoyageAdminFormValues>({
        validationSchema: schema,
        initialValues: {
            tripId: '',
            waterRouteId: '',
            scheduledDepartureAt: null,
            startedAt: null,
            arrivedAt: null,
            boatIds: [],
            guideIds: [],
        },
    });

const quasarField = createQuasarFieldBinder(defineField);
const [tripId, tripIdProps] = quasarField('tripId');
const [waterRouteId, waterRouteIdProps] = quasarField('waterRouteId');
const [boatIds] = quasarField('boatIds');
const [guideIds] = quasarField('guideIds');

const { tripOptions, programTimezone } = useProgramTripSelectOptions({ includeWaterRouteId: true });
const { onWaterMark } = useOnWaterVoyages(programTimezone);

watch(tripId, (id) => {
    const match = tripOptions.value?.find((opt) => opt.value === String(id ?? '').trim());
    if (match?.waterRouteId) {
        setFieldValue('waterRouteId', match.waterRouteId);
    }
});

const { data: waterRoutesRaw } = useProgramWaterRoutes(powersync.activeProgramIdRef);

const waterRouteOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null }>(waterRoutesRaw.value)?.map((wr) => ({
        value: String(wr.id),
        label: String(wr.name ?? '—'),
    })) ?? null,
);

const { data: boatsRaw } = useProgramBoats(powersync.activeProgramIdRef);

const boatOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null }>(boatsRaw.value)?.map((b) => ({
        value: String(b.id),
        label: `${b.name ?? '—'}${onWaterMark(b.id)}`,
    })) ?? null,
);

const { data: guidesRaw } = useProgramGuides(powersync.activeProgramIdRef);

const guideOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null }>(guidesRaw.value)?.map((g) => ({
        value: String(g.id),
        label: `${g.name ?? '—'}${onWaterMark(g.id)}`,
    })) ?? null,
);

const submit = handleSubmit(async (values: VoyageAdminFormValues) => {
    await saveAndAnnounce(
        async () => {
            const saved = await createVoyage(
                {
                    programId: programId.value,
                    tripId: values.tripId,
                    waterRouteId: values.waterRouteId,
                    scheduledDepartureAt: null,
                    status: 'ready',
                    startedAt: null,
                    arrivedAt: null,
                },
                {
                    boatIds: values.boatIds,
                    guideIds: values.guideIds,
                },
            );
            await router.push(
                controlContextNamedRoute(route, 'control.voyages.edit', {
                    voyageId: saved.value,
                }),
            );
            return saved;
        },
        {
            kind: 'saved',
            done: t('programsControlAdmin.voyageCreated'),
            errorGeneric: t('programsControl.errorGeneric'),
        },
    );
});
</script>
