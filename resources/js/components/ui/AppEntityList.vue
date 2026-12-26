<template>
    <q-list
        bordered
        separator
        class="bg-white rounded-borders border-[color-mix(in_srgb,var(--q-primary)_12%,transparent)]"
        :class="listClass"
    >
        <slot />
    </q-list>
</template>

<script setup lang="ts">
withDefaults(
    defineProps<{
        listClass?: string;
    }>(),
    { listClass: '' },
);
</script>