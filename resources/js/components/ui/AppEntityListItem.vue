<template>
    <q-item class="hover:bg-black/5">
        <q-item-section v-if="$slots.avatar" avatar>
            <slot name="avatar" />
        </q-item-section>
        <q-item-section>
            <component
                :is="to ? 'RouterLink' : 'button'"
                data-row-opener
                class="entity-open text-h6 text-left wrap-anywhere"
                :aria-labelledby="$slots.status ? `${titleId} ${statusId}` : undefined"
                :aria-describedby="caption || deletionBlock ? captionId : undefined"
                v-bind="to ? { to } : { type: 'button' }"
                @click="emit('open')"
            >
                <span :id="titleId">{{ title }}</span>
            </component>
            <div v-if="$slots.status" :id="statusId">
                <slot name="status" />
            </div>
            <div v-if="caption || deletionBlock" :id="captionId">
                <q-item-label v-if="caption" caption class="wrap-anywhere">{{ caption }}</q-item-label>
                <q-item-label v-if="deletionBlock" caption class="wrap-anywhere">{{ deletionBlock }}</q-item-label>
            </div>
        </q-item-section>
        <q-item-section v-if="$slots.action" side class="z-1">
            <slot name="action" />
        </q-item-section>
        <q-item-section v-else-if="!noDelete && !deletionBlock" side class="z-1">
            <q-btn
                flat
                dense
                color="negative"
                icon="delete"
                class="min-h-11!"
                :label="t('common.delete')"
                :aria-label="t('common.actionNamed', { action: t('common.delete'), name: title })"
                @click="emit('delete')"
            />
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';
import type { RouteLocationRaw } from 'vue-router';

/**
 * A row of `AppEntityList`: a click anywhere on it opens the record, except on its « Delete » button, or on what the slot
 * `action` puts in its place.
 */
defineProps<{
    title: string;
    caption?: string;
    /** The page of the record. Without it, the row emits `open`. */
    to?: RouteLocationRaw;
    /** For a record that is deleted from its own form, or while nobody knows whether it can be. */
    noDelete?: boolean;
    /** Why the record cannot be deleted. It takes the place of the button. */
    deletionBlock?: string;
}>();

const emit = defineEmits<{
    open: [];
    delete: [];
}>();

const { t } = useI18n();
const titleId = useId();
const statusId = useId();
const captionId = useId();
</script>

<style scoped>
/* The button or the link covers the whole row. The action stays above it. */
.entity-open::after {
    content: '';
    position: absolute;
    inset: 0;
    cursor: pointer;
}

.entity-open:focus-visible {
    outline: none;
}

.entity-open:focus-visible::after {
    outline: 2px solid var(--q-primary);
    outline-offset: -2px;
}
</style>
