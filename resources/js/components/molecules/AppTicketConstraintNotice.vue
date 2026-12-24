<template>
    <!-- Always there: a screen reader only reads what changes inside of it. -->
    <div role="status">
        <AppAlertBanner v-if="warnings.length > 0">
            <div class="text-weight-medium">{{ t('ticketConstraints.title') }}</div>
            <div v-for="warning in warnings" :key="warning">{{ warning }}</div>
            <div v-if="constraints?.notes" class="whitespace-pre-line">
                {{ t('ticketConstraints.notes', { notes: constraints.notes }) }}
            </div>
        </AppAlertBanner>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ticketConstraintWarnings, type StaffTripTicketConstraints } from '../../utilities/trip-ticket-constraints';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

const props = defineProps<{
    /** Null for a trip without any. */
    constraints: StaffTripTicketConstraints | null;
    /** By ticket type id. */
    quantities: Record<string, number>;
    ticketTypeTitlesById: Record<string, string>;
}>();

const { t } = useI18n();

const warnings = computed((): string[] =>
    ticketConstraintWarnings({
        constraints: props.constraints,
        quantities: props.quantities,
        titlesById: props.ticketTypeTitlesById,
        t,
    }),
);
</script>
