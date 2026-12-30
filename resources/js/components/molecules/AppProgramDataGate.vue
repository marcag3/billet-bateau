<template>
    <q-page v-if="isPending" class="p-4">
        <AppSyncPendingNotice
            v-if="isCreatedHere"
            is-missing
            is-page-title
            :loading-title="t('sync.programCreated.sending')"
            :loading-hint="t('sync.programCreated.sendingHint')"
            :missing-title="t('sync.programCreated.title')"
            :network-hint="t('sync.programCreated.networkHint')"
            :blocked-hint="t('sync.programCreated.blockedHint')"
            :sign-in-hint="t('sync.programCreated.signInHint')"
        />
        <AppSyncPendingNotice
            v-else
            is-page-title
            :loading-title="t(sync.contentLoadingTitleKey)"
            :loading-hint="t(sync.contentLoadingHintKey)"
            :is-missing="isQueueRead && programLoadState === 'missing'"
            :missing-title="t('sync.programMissing.title')"
            :network-hint="t('sync.programMissing.networkHint')"
            :blocked-hint="t('sync.programMissing.blockedHint')"
        />
    </q-page>
    <slot v-else />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useCurrentProgramMembershipRole } from "../../composables/useCurrentProgramMembershipRole";
import { useProgramQuery } from "../../composables/useProgram";
import { useSyncReadiness } from "../../composables/useSyncReadiness";
import { createdProgramIds } from "../../powersync/created-programs";
import { programLoadState } from "../../powersync/program-load-state";
import AppSyncPendingNotice from "./AppSyncPendingNotice.vue";

/**
 * Holds the pages of a program until its data are on the device: an empty list would be a false answer. They wait for
 * the program itself too, whose timezone says which departures are of today. A program created here waits for the
 * server too, which may refuse it.
 */
defineSlots<{ default(): unknown }>();

const { t } = useI18n();
const sync = useSyncReadiness();
const route = useRoute();

const programId = computed(() => String(route.params.programId ?? "").trim());
const { role } = useCurrentProgramMembershipRole(programId);

const isCreatedHere = computed(() => createdProgramIds.value?.has(programId.value) === true);

/** The role of the creator comes from the server: it proves that the program was received. */
const isWaitingForServer = computed(() => isCreatedHere.value && role.value === null);

/** Until then, nobody knows whether the program was created here. */
const isQueueRead = computed(() => createdProgramIds.value !== null);

/** Not « it exists »: the page of a program that is gone says so. */
const { isReady: isProgramRead } = useProgramQuery(programId);

const isPending = computed(
    () => sync.isContentPending || !isQueueRead.value || isWaitingForServer.value || !isProgramRead.value,
);
</script>
