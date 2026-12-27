<template>
    <q-item v-if="isReady && rows.length === 0">
        <q-item-section>
            <q-item-label>{{ message }}</q-item-label>
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
defineProps<{
    rows: readonly unknown[];
    /** Whether the rows are loaded: until then, nobody knows that the list is empty. */
    isReady: boolean;
    message: string;
}>();
</script>
