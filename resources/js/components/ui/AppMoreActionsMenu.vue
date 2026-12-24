<template>
    <q-btn flat no-caps color="primary" icon="more_vert" class="min-h-11! min-w-11!" :round="label == null"
        :label="label" :aria-label="name">
        <q-menu auto-close anchor="bottom right" self="top right">
            <q-list>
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
