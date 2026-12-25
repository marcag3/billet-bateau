<template>
    <q-item>
        <q-item-section class="wrap-anywhere">{{ name }}</q-item-section>
        <q-item-section side>
            <div class="row no-wrap items-center">
                <q-btn
                    v-if="hasBooking"
                    flat
                    dense
                    color="primary"
                    class="min-h-11!"
                    :label="t('programsControlAdmin.viewBooking')"
                    :aria-label="t('common.actionNamed', { action: t('programsControlAdmin.viewBooking'), name })"
                    @click="emit('open-booking')"
                />
                <q-btn
                    v-if="canRemove"
                    flat
                    dense
                    color="negative"
                    icon="person_remove"
                    class="min-h-11! min-w-11!"
                    :aria-label="removeLabel"
                    @click="emit('remove')"
                />
            </div>
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PassengerOutput } from '../../powersync/passengers.collection';
import { moveFocusFromRow } from '../../utilities/focus-after-removal';

const props = defineProps<{
    passenger: PassengerOutput;
    canRemove: boolean;
}>();

const emit = defineEmits<{
    'open-booking': [];
    remove: [];
}>();

const { t } = useI18n();
const instance = getCurrentInstance();

const name = computed(() => props.passenger.name ?? '—');
const hasBooking = computed(() => props.passenger.booking_id !== null);

const removeLabel = computed(() =>
    hasBooking.value
        ? t('programsControl.undoCheckInName', { name: name.value })
        : t('programsControl.removePassengerName', { name: name.value }),
);

onBeforeUnmount(() => {
    moveFocusFromRow(instance?.proxy?.$el as HTMLElement);
});
</script>
