<template>
    <q-layout view="hHh lpr fFf">
        <q-header elevated class="bg-[linear-gradient(180deg,color-mix(in_srgb,var(--q-primary)_90%,white)_90%,var(--q-secondary))] text-white">
            <q-toolbar>
                <q-btn flat no-caps icon="home" class="min-h-11! min-w-11!" :aria-label="t('publicLayout.home')"
                    :label="$q.screen.gt.xs ? t('publicLayout.home') : undefined" :to="{ name: 'public.home' }" />
                <q-space />
                <PublicCustomerMenu />
                <AppLanguageSwitcher on-dark-header />
            </q-toolbar>
        </q-header>
        <q-page-container class="sm:px-6 md:px-12">
            <AppPageLoadNotice class="m-4" />
            <router-view />
        </q-page-container>
    </q-layout>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import AppLanguageSwitcher from '../components/AppLanguageSwitcher.vue';
import AppPageLoadNotice from '../components/molecules/AppPageLoadNotice.vue';
import PublicCustomerMenu from '../components/PublicCustomerMenu.vue';

const { t } = useI18n();
</script>
