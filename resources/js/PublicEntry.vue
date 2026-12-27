<template>
    <!-- The layout comes with the first page. -->
    <AppPageLoadNotice v-if="route.matched.length === 0" class="m-4" />
    <router-view />
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import AppPageLoadNotice from './components/molecules/AppPageLoadNotice.vue';

const route = useRoute();
</script>
