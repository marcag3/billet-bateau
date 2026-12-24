<template>
    <q-item role="listitem">
        <q-item-section>
            <q-item-label class="text-weight-medium">{{ title }}</q-item-label>
            <q-item-label caption>{{ operationLabel }}</q-item-label>
            <q-item-label v-if="departureLabel" caption>{{ departureLabel }}</q-item-label>
            <q-item-label v-if="notice.booking_name" caption>
                {{ t('sync.notices.booking', { name: notice.booking_name }) }}
            </q-item-label>
            <q-item-label v-if="notice.details" caption class="break-words">{{ notice.details }}</q-item-label>
            <q-item-label v-for="reason in reasons" :key="reason" :class="{ 'text-negative': isRefused }">
                {{ reason }}
            </q-item-label>
            <q-item-label caption>
                {{ t(isRefused ? 'sync.notices.recordedAt' : 'sync.notices.warnedAt', { time: recordedAtLabel }) }}
            </q-item-label>
        </q-item-section>
        <q-item-section side top>
            <q-btn flat round dense icon="close" :aria-label="t('sync.notices.dismissOne', { subject: dismissSubject })"
                @click="emit('dismiss')" />
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatLastSyncedAt } from '../../composables/useSyncHealth';
import type { UploadNotice } from '../../powersync/upload-notices';
import { formatIsoInTimezone } from '../../utilities/program-timezone-datetime';

const props = defineProps<{ notice: UploadNotice }>();

const emit = defineEmits<{ dismiss: [] }>();

const { t, te, locale } = useI18n();

const typeLabel = computed(() => {
    const key = `sync.notices.types.${props.notice.entity_type}`;

    return te(key) ? t(key) : props.notice.entity_type;
});

const departureLabel = computed(() =>
    [
        props.notice.trip_name,
        props.notice.departure_at &&
            formatIsoInTimezone(props.notice.departure_at, props.notice.timezone, locale.value, {
                dateStyle: 'medium',
                timeStyle: 'short',
            }),
    ]
        .filter(Boolean)
        .join(' · '),
);

const title = computed(() => props.notice.name || typeLabel.value);

const isRefused = computed(() => props.notice.outcome === 'rejected');

const operationLabel = computed(() =>
    [
        props.notice.name && typeLabel.value,
        t(isRefused.value ? `sync.notices.operations.${props.notice.op}` : 'sync.notices.savedWithWarning'),
    ]
        .filter(Boolean)
        .join(' · '),
);

const dismissSubject = computed(() =>
    [typeLabel.value, props.notice.name || departureLabel.value].filter(Boolean).join(', '),
);

const reasons = computed(() =>
    props.notice.reasons.length > 0 ? props.notice.reasons : [t('sync.notices.noReason')],
);

const recordedAtLabel = computed(() => formatLastSyncedAt(new Date(props.notice.recorded_at), locale.value));
</script>
