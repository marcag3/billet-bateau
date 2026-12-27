<template>
    <AppProgramDataGate>
        <router-view />
    </AppProgramDataGate>
    <AppProgramControlContextNav />
</template>

<script setup lang="ts">
import AppProgramDataGate from "../components/molecules/AppProgramDataGate.vue";
import AppProgramControlContextNav from "./AppProgramControlContextNav.vue";
</script>
