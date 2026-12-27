<template>
    <AppBootstrapGate
        :class="sync.hasStartFailed && 'p-4'"
        :ready="!sync.isBootstrapping"
        :loading-title="t('sync.preparingLocal')"
        :loading-subcopy="t('sync.preparingLocalHint')"
        :failed="sync.hasStartFailed"
        :needs-reload="sync.startNeedsReload"
        @retry="sync.retryStart"
    >
        <router-view />
    </AppBootstrapGate>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useSyncReadiness } from "../composables/useSyncReadiness";
import AppBootstrapGate from "../components/ui/AppBootstrapGate.vue";

const { t } = useI18n();
const sync = useSyncReadiness();
</script>
