<template>
    <q-page :class="[pageClass, fillHeight && 'column no-wrap']">
        <div class="column no-wrap gap-4" :class="fillHeight && 'flex-1'">
            <slot name="header" />
            <div v-if="$slots.filters">
                <slot name="filters" />
            </div>
            <slot />
        </div>
    </q-page>
</template>

<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(
    defineProps<{
        /** Default page padding (`p-4`). */
        paddingClass?: string;
        /** Makes the content as tall as the window, so that a `flex-1` child fills what the rest leaves. */
        fillHeight?: boolean;
    }>(),
    {
        paddingClass: "p-4",
    },
);

const pageClass = computed(() => props.paddingClass);
</script>
