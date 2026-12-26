<template>
    <section class="public-program-banner relative column no-wrap justify-between text-white">
        <div class="absolute-full">
            <q-img :src="imageUrl" height="100%" />
        </div>
        <div class="public-program-banner__text">
            <h1 class="public-program-banner__name m-0! text-weight-bold">{{ name }}</h1>
        </div>
        <div v-if="description" class="public-program-banner__text">
            <p :id="descriptionId" ref="descriptionText" class="text-subtitle2 m-0! break-words"
                :class="{ 'public-program-banner__description--short': !isDescriptionOpen }">
                {{ description }}
                <q-resize-observer @resize="measureDescription" />
            </p>
            <q-btn v-if="isDescriptionCut" flat no-caps class="min-h-11! -ml-4! -mb-2!" :aria-expanded="isDescriptionOpen"
                :aria-controls="descriptionId"
                :label="t(isDescriptionOpen ? 'publicProgram.showLess' : 'publicProgram.showMore')"
                @click="isDescriptionOpen = !isDescriptionOpen" />
        </div>
    </section>
</template>

<script setup lang="ts">
import { onMounted, ref, useId, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';

defineProps<{
    name?: string;
    description?: string | null;
    imageUrl: string;
}>();

const isDescriptionOpen = defineModel<boolean>('isDescriptionOpen', { default: false });

const { t } = useI18n();
const descriptionId = useId();
const descriptionText = useTemplateRef<HTMLElement>('descriptionText');
const isDescriptionCut = ref(false);

function measureDescription(): void {
    const text = descriptionText.value;
    // Once open, nothing is cut any more, but the button must stay to close it.
    if (text !== null && !isDescriptionOpen.value) {
        isDescriptionCut.value = text.scrollHeight > text.clientHeight;
    }
}

onMounted(measureDescription);
</script>

<style scoped>
/* The texts are in the flow over the image: the banner grows with them instead of cutting them. */
.public-program-banner {
    min-height: 300px;
}

.public-program-banner__text {
    position: relative;
    padding: 16px;
    background: var(--app-image-overlay);
}

.public-program-banner__name {
    font-size: 2.125rem;
    line-height: 2.5rem;
    overflow-wrap: break-word;
}

.public-program-banner__description--short {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
}

.public-program-banner :focus-visible {
    outline-color: white !important;
}

/* A phone, upright or on its side. */
@media (max-width: 599.98px), (max-height: 499.98px) {
    .public-program-banner {
        min-height: 150px;
    }

    .public-program-banner__text {
        padding: 8px 16px;
    }

    .public-program-banner__name {
        font-size: 1.5rem;
        line-height: 2rem;
    }

    .public-program-banner__description--short {
        -webkit-line-clamp: 2;
    }
}
</style>
