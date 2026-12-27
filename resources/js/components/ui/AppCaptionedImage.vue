<template>
    <!-- The caption is in the flow over the image, so the box grows with a long text instead of cutting its first lines.
         `overflow-hidden` would keep the ratio and cut them all the same. -->
    <div class="relative-position full-width overflow-clip column no-wrap justify-end"
        :style="{ aspectRatio: ratio, minHeight: height }">
        <div class="absolute-full">
            <!-- The caption names the image, so a screen reader would read it twice with an `alt`. -->
            <q-img :src="src" height="100%" alt="" @error="emit('error')" />
        </div>
        <!-- Outside the `q-img`, which shows its content only once the image is loaded. -->
        <div class="relative-position p-4 text-white break-words bg-[var(--app-image-overlay)]">
            <slot />
        </div>
    </div>
</template>

<script setup lang="ts">
/** An image with a text over its bottom, readable while the image loads, when it fails, and on any color. */
defineProps<{
    src?: string;
    ratio?: string | number;
    /** At least: a long text makes the box taller. */
    height?: string;
}>();

const emit = defineEmits<{
    error: [];
}>();
</script>
