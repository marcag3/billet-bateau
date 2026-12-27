<template>
    <div class="relative-position full-width overflow-hidden">
        <!-- The caption names the image, so a screen reader would read it twice with an `alt`. -->
        <q-img :src="src" :ratio="ratio" :height="height" alt="" @error="emit('error')" />
        <!-- Outside the `q-img`, which shows its content only once the image is loaded. -->
        <div class="absolute-bottom p-4 text-white bg-[var(--app-image-overlay)]">
            <slot />
        </div>
    </div>
</template>

<script setup lang="ts">
/** An image with a text over its bottom, readable while the image loads, when it fails, and on any color. */
defineProps<{
    src?: string;
    ratio?: string | number;
    height?: string;
}>();

const emit = defineEmits<{
    error: [];
}>();
</script>
