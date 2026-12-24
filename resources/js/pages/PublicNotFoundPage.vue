<template>
    <q-page class="max-w-[560px] mx-auto p-4">
        <PublicErrorCard :message="t('notFoundPage.title')" />
    </q-page>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import PublicErrorCard from '../components/molecules/PublicErrorCard.vue';

const { t } = useI18n();
</script>
