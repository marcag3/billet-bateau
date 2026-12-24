<template>
    <q-btn flat no-caps color="primary" icon="more_vert" class="min-h-11! min-w-11!" :round="label == null"
        :label="label" :aria-label="name">
        <q-menu auto-close anchor="bottom right" self="top right">
            <!-- The actions are buttons, which a list may not hold directly. -->
            <q-list role="none">
                <slot />
            </q-list>
        </q-menu>
    </q-btn>
</template>

<script setup lang="ts">
defineProps<{
    /** Read by screen readers: says what the actions are for, and starts with the visible label. */
    name: string;
    label?: string;
}>();
</script>

<style scoped>
/* Same outline as in AppControlPanelTripCard.vue, inside the item because the menu cuts what sticks out. */
.q-list :deep(.q-item:focus-visible) {
    outline: 2px solid var(--q-primary) !important;
    outline-offset: -2px;
}
</style>
