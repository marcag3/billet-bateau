<template>
    <AppProgramDataGate>
        <router-view />
    </AppProgramDataGate>
    <AppProgramEditContextNav />
</template>

<script setup lang="ts">
import AppProgramDataGate from "../components/molecules/AppProgramDataGate.vue";
import AppProgramEditContextNav from "./AppProgramEditContextNav.vue";
</script>
