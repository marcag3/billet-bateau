<template>
    <q-item v-if="rows?.length === 0">
        <q-item-section>
            <q-item-label>{{ message }}</q-item-label>
        </q-item-section>
    </q-item>
</template>

<script setup lang="ts">
defineProps<{
    /** Null until they are loaded: nobody knows yet that the list is empty. */
    rows: readonly unknown[] | null;
    message: string;
}>();
</script>
