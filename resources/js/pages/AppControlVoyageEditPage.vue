<template>
    <AppEntityEditPageLayout
        :title="t('programsControlAdmin.editVoyageTitle')"
        :back-to="backTo"
        :back-label="t('programsControlAdmin.backToVoyages')"
    >
        <AppControlVoyageEditForm
            v-if="voyageId.length > 0"
            :voyage-id="voyageId"
            @deleted="onVoyageDeleted"
            @open-booking="onOpenBooking"
        />
    </AppEntityEditPageLayout>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { controlContextNamedRoute } from '../utilities/control-context-route';
import AppEntityEditPageLayout from '../layouts/AppEntityEditPageLayout.vue';
import AppControlVoyageEditForm from '../components/control-panel/AppControlVoyageEditForm.vue';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const voyageId = computed(() => String(route.params.voyageId ?? '').trim());

const backTo = computed(() => controlContextNamedRoute(route, 'control.voyages.list'));

async function onVoyageDeleted(): Promise<void> {
    await router.push(backTo.value);
}

async function onOpenBooking(bookingId: string): Promise<void> {
    await router.push(
        controlContextNamedRoute(route, 'control.bookings.edit', { bookingId }),
    );
}
</script>
