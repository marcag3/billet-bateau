<template>
    <q-card flat bordered class="bg-white">
        <q-card-section class="column items-center text-center gap-3 py-8">
            <q-icon :name="icon" :color="iconColor" size="48px" />
            <h1 class="text-h6 mb-0">{{ message }}</h1>
            <slot />
            <q-btn v-if="canRetry" color="primary" no-caps class="min-h-11!" :label="t('publicCustomerBookings.retry')"
                @click="emit('retry')" />
            <q-btn no-caps color="primary" class="min-h-11!" :flat="canRetry || $slots.default !== undefined"
                :label="t('publicCustomerBookings.seePrograms')" :to="{ name: 'public.home' }" />
            <q-btn v-if="showBookings" flat no-caps color="primary" class="min-h-11!"
                :label="t('publicCustomerMenu.bookings')" :to="{ name: 'public.customer.bookings' }" />
        </q-card-section>
    </q-card>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';

/** Replaces the content of a public page that has nothing to show, and always offers a next step. */
withDefaults(
    defineProps<{
        message: string;
        icon?: string;
        iconColor?: string;
        /** The same request may succeed later. */
        canRetry?: boolean;
        /** The page is about a booking. Signed-out customers are sent to the sign-in page from there. */
        showBookings?: boolean;
    }>(),
    {
        icon: 'error_outline',
        iconColor: 'negative',
        canRetry: false,
        showBookings: false,
    },
);

defineSlots<{
    /** The main action, when the page has a better one than the programs. */
    default?: () => unknown;
}>();

const emit = defineEmits<{ retry: [] }>();

const { t } = useI18n();
</script>
