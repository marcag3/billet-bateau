<template>
    <AppEntityCreatePageLayout
        :title="t('programsControlAdmin.createVoyageTitle')"
        :back-to="backTo"
        :back-label="t('programsControlAdmin.backToVoyages')"
    >
        <AppCardSection :label="t('programsControlAdmin.voyageDetails')">
            <AppForm :has-changes="hasChanges" @submit="submit">
                <div class="column gap-4">
                    <AppSingleSelect
                        v-model="tripId"
                        v-bind="tripIdProps"
                        :options="tripOptions"
                        :missing-label="t('programsControl.tripNotFound')"
                        :label="t('programsControlAdmin.trip')"
                        :disable="isSubmitting"
                    />
                    <AppSingleSelect
                        v-model="waterRouteId"
                        v-bind="waterRouteIdProps"
                        :options="waterRouteOptions"
                        :missing-label="t('programsControl.waterRouteNotFound')"
                        :label="t('programsControlAdmin.waterRoute')"
                        :disable="isSubmitting"
                    />
                    <AppMultiSelect
                        v-model="boatIds"
                        :options="boatOptions"
                        :missing-label="t('programsControl.boatNotFound')"
                        :label="t('programsControl.selectBoats')"
                        :disable="isSubmitting"
                    />
                    <AppMultiSelect
                        v-model="guideIds"
                        :options="guideOptions"
                        :missing-label="t('programsControl.guideNotFound')"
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
import { useFormBaseline } from '../composables/useFormBaseline';
import { controlContextNamedRoute } from '../utilities/control-context-route';
import { inAnyOrder } from '../utilities/in-any-order';
import AppEntityCreatePageLayout from '../layouts/AppEntityCreatePageLayout.vue';
import AppMultiSelect from '../components/molecules/AppMultiSelect.vue';
import AppSingleSelect from '../components/molecules/AppSingleSelect.vue';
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

const schema = computed(() => createVoyageAdminFormSchema(t, { isTripRequired: true }));
const { handleSubmit, defineField, isSubmitting, setFieldValue, resetForm, values: typed } =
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
    liveQueryRows<{ id: string; name: string | null; retired_at: string | null }>(boatsRaw.value)?.map((b) => ({
        value: String(b.id),
        label: `${b.name ?? '—'}${onWaterMark(b.id)}`,
        isRetired: b.retired_at != null,
    })) ?? null,
);

const { data: guidesRaw } = useProgramGuides(powersync.activeProgramIdRef);

const guideOptions = computed(() =>
    liveQueryRows<{ id: string; name: string | null; retired_at: string | null }>(guidesRaw.value)?.map((g) => ({
        value: String(g.id),
        label: `${g.name ?? '—'}${onWaterMark(g.id)}`,
        isRetired: g.retired_at != null,
    })) ?? null,
);

const { hasChanges } = useFormBaseline(() => ({
    ...typed,
    boatIds: inAnyOrder(typed.boatIds),
    guideIds: inAnyOrder(typed.guideIds),
}));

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
            resetForm();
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
