<template>
    <q-card ref="cardRef" flat bordered class="bg-white">
        <q-card-section class="column items-center text-center gap-3 py-8!">
            <q-icon :name="icon" :color="iconColor" size="48px" />
            <h1 class="text-h6 mb-0">{{ message }}</h1>
            <slot />
            <q-btn v-if="canRetry" ref="retryRef" color="primary" no-caps class="min-h-11!"
                :label="t('publicCustomerBookings.retry')" :loading="isRetrying" @click="emit('retry')" />
            <q-btn no-caps color="primary" class="min-h-11!" :flat="canRetry || $slots.default !== undefined"
                :label="t('publicCustomerBookings.seePrograms')" :to="{ name: 'public.home' }" />
            <q-btn v-if="showBookings" flat no-caps color="primary" class="min-h-11!"
                :label="t('publicCustomerMenu.bookings')" :to="{ name: 'public.customer.bookings' }" />
        </q-card-section>
    </q-card>
</template>

<script setup lang="ts">
import { onBeforeUnmount, useTemplateRef, watch } from 'vue';
import type { QBtn, QCard } from 'quasar';
import { useI18n } from 'vue-i18n';
import { usePublicPageTitle } from '../../composables/usePublicPageTitle';
import { moveFocusToPageTitle } from '../../utilities/focus-after-removal';

/**
 * Replaces the content of a public page that has nothing to show, and always offers a next step. Its message is the
 * title of the page, in the tab too.
 */
const props = withDefaults(
    defineProps<{
        message: string;
        icon?: string;
        iconColor?: string;
        /** The same request may succeed later. */
        canRetry?: boolean;
        /** Keep the card meanwhile: its button, which has the focus, shows that it loads. */
        isRetrying?: boolean;
        /** The page is about a booking. Signed-out customers are sent to the sign-in page from there. */
        showBookings?: boolean;
    }>(),
    {
        icon: 'error_outline',
        iconColor: 'negative',
        canRetry: false,
        isRetrying: false,
        showBookings: false,
    },
);

defineSlots<{
    /** The main action, when the page has a better one than the programs. */
    default?: () => unknown;
}>();

const emit = defineEmits<{ retry: [] }>();

const { t } = useI18n();
usePublicPageTitle(() => props.message);
const cardRef = useTemplateRef<QCard>('cardRef');
const retryRef = useTemplateRef<QBtn>('retryRef');

function leaveFocusOf(component: QBtn | QCard | null): void {
    if (component !== null) {
        moveFocusToPageTitle(component.$el as HTMLElement);
    }
}

// The next answer may be one that no other try can change.
watch(
    () => props.canRetry,
    () => leaveFocusOf(retryRef.value),
);
onBeforeUnmount(() => leaveFocusOf(cardRef.value));
</script>
