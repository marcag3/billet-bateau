<template>
    <q-page class="p-4">
        <AppPageHeader :title="t('programsList.title')">
            <template #actions>
                <q-btn color="primary" icon="add" :label="t('programsList.addProgram')"
                    :to="{ name: 'programs.create' }" />
            </template>
        </AppPageHeader>

        <AppBootstrapGate
            :ready="!sync.isBootstrapping"
            :loading-title="t('sync.preparingLocal')"
            :loading-subcopy="t('sync.preparingLocalHint')"
            :failed="sync.hasStartFailed"
            :needs-reload="sync.startNeedsReload"
            @retry="sync.retryStart"
        >
            <q-tabs v-model="programTab" class="mb-4" active-color="primary" align="left" dense no-caps>
                <q-tab name="active" :label="t('programsList.tabActive')" />
                <q-tab name="archived" :label="t('programsList.tabArchived')" />
            </q-tabs>

            <AppSyncPendingNotice
                v-if="sync.isContentPending"
                :loading-title="t(sync.contentLoadingTitleKey)"
                :loading-hint="t(sync.contentLoadingHintKey)"
                :is-missing="sync.pendingPhase === 'user_scope'"
                :missing-title="t('sync.programsMissing.title')"
                :network-hint="t('sync.programsMissing.networkHint')"
                :blocked-hint="t('sync.programsMissing.blockedHint')"
            >
                <div v-if="filteredPrograms.length === 0" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 mt-4">
                    <q-card v-for="i in 3" :key="`prog-skel-${i}`">
                        <q-skeleton height="160px" square />
                        <q-card-section>
                            <q-skeleton type="text" class="text-subtitle1" />
                            <q-skeleton type="text" width="60%" />
                        </q-card-section>
                    </q-card>
                </div>
            </AppSyncPendingNotice>
            <!-- Also while the list is missing: a program created on this device is already here. -->
            <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 mt-4">
                <AppEmptyListRow class="col-span-full" :rows="sync.isContentPending ? null : filteredPrograms" :message="emptyListMessage" />
                <div v-for="program in filteredPrograms" :key="String(program.id)">
                    <q-card>
                        <AppCaptionedImage :src="programListBannerSrc(program)" :ratio="16 / 9"
                            :style="programListBannerStyle(program)"
                            @error="markProgramBannerLoadFailed(program)">
                            <div class="text-h6">{{ program.name }}</div>
                            <!-- As many lines as fit under a short name on a computer. The page of the program has the whole text. -->
                            <div class="text-subtitle2 line-clamp-7" v-if="programDescription(program)">
                                {{ programDescription(program) }}
                            </div>
                        </AppCaptionedImage>

                        <q-card-section class="col-grow">
                            <div v-if="addressDisplayLines(program).length"
                                class="row no-wrap items-start text-body2 text-grey-9 gap-2">
                                <q-icon name="place" size="sm" class="pt-1" />
                                <div class="wrap-anywhere">
                                    <div v-for="(line, i) in addressDisplayLines(
                                        program,
                                    )" :key="`addr-${String(program.id)}-${i}`">
                                        {{ line }}
                                    </div>
                                </div>
                            </div>
                            <div v-else class="text-caption text-grey-9">
                                {{ t("programsList.noAddress") }}
                            </div>
                        </q-card-section>
                        <q-separator />
                        <q-card-actions align="evenly">
                            <q-btn icon="edit" color="primary" flat no-caps :label="t('programsList.editProgram')"
                                :to="{
                                    name: 'programs.edit',
                                    params: { programId: String(program.id) },
                                }" />
                            <q-btn icon="dashboard" color="primary" flat no-caps
                                :label="t('programsList.controlPanel')" :to="{
                                    name: 'programs.control',
                                    params: { programId: String(program.id) },
                                }" />
                        </q-card-actions>
                    </q-card>
                </div>
            </div>
        </AppBootstrapGate>
    </q-page>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";

import { useLiveQuery } from "../composables/useLiveQuery";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";

const powersync = getAppPowerSyncContext();
import { liveQueryRows, rowsSoFar } from "../powersync/live-query-casts";
import type { ProgramOutput } from "../powersync/programs.collection";
import {
    PROGRAM_BANNER_FALLBACK_URL,
    programBannerUrlFromObjectKey,
} from "../utilities/program-banner-url";
import { isProgramArchivedByEndDateYmd } from "../utilities/program-helpers";
import AppCaptionedImage from "../components/ui/AppCaptionedImage.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";
import AppBootstrapGate from "../components/ui/AppBootstrapGate.vue";
import AppSyncPendingNotice from "../components/molecules/AppSyncPendingNotice.vue";
import { usePageLayout } from "../composables/usePageLayout";
import { useSyncReadiness } from "../composables/useSyncReadiness";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

usePageLayout({ documentTitleKey: "programsList.title" });

const programsCollection = powersync.collections.programs;

const { data: programs, isReady: areProgramsReady } = useLiveQuery(
    (queryBuilder) => {
        const col = programsCollection.value;
        if (!col) return undefined;
        return queryBuilder
            .from({ p: col })
            .orderBy(({ p }) => p.id, "desc");
    },
    [programsCollection],
);

const sync = useSyncReadiness({
    streams: ["user_scope"],
    liveQueryLoading: computed(() => !areProgramsReady.value),
});

/** In the address, so that a page can open the list on the tab that holds a program. */
const programTab = computed({
    get: () => (route.query.tab === "archived" ? "archived" : "active"),
    set: (tab: "active" | "archived") => {
        void router.replace({ query: tab === "archived" ? { tab } : {} });
    },
});
const programBannerLoadFailedIds = ref<Set<string>>(new Set());

function programListBannerSrc(program: ProgramOutput): string {
    const id = String(program.id);
    if (programBannerLoadFailedIds.value.has(id)) {
        return PROGRAM_BANNER_FALLBACK_URL;
    }
    return programBannerUrlFromObjectKey(program.banner_object_key);
}

function programListBannerStyle(program: ProgramOutput): Record<string, string> {
    const key =
        program.banner_object_key != null
            ? String(program.banner_object_key).trim()
            : "";
    if (key.length > 0 && !programBannerLoadFailedIds.value.has(String(program.id))) {
        return {};
    }
    const hex =
        typeof program.theme_color === "string"
            ? program.theme_color.trim()
            : "";
    return { background: hex.length > 0 ? hex : "#e0e0e0" };
}

function markProgramBannerLoadFailed(program: ProgramOutput): void {
    const id = String(program.id);
    if (programBannerLoadFailedIds.value.has(id)) {
        return;
    }
    programBannerLoadFailedIds.value = new Set([
        ...programBannerLoadFailedIds.value,
        id,
    ]);
}

/** `sync.isContentPending` says when some may still be missing. */
const receivedPrograms = computed(() => rowsSoFar(liveQueryRows<ProgramOutput>(programs.value)));

const filteredPrograms = computed((): ProgramOutput[] => {
    const list = receivedPrograms.value;
    if (programTab.value === "active") {
        return list.filter(
            (p) =>
                p != null &&
                !isProgramArchivedByEndDateYmd(p.end_date, p.timezone),
        );
    }
    return list.filter(
        (p) =>
            p != null &&
            isProgramArchivedByEndDateYmd(p.end_date, p.timezone),
    );
});

const emptyListMessage = computed(() => {
    if (receivedPrograms.value.length === 0) {
        return t("programsList.empty");
    }
    if (programTab.value === "active") {
        return t("programsList.emptyActive");
    }
    return t("programsList.emptyArchived");
});

function programDescription(p: ProgramOutput): string {
    const d = p.description;
    if (d == null) {
        return "";
    }
    const s = String(d).trim();

    return s;
}

function addressDisplayLines(p: ProgramOutput): string[] {
    const lines: string[] = [];
    const l1 = p.line_1 != null ? String(p.line_1).trim() : "";
    const l2 = p.line_2 != null ? String(p.line_2).trim() : "";
    if (l1.length > 0) {
        lines.push(l1);
    }
    if (l2.length > 0) {
        lines.push(l2);
    }
    const city = p.city != null ? String(p.city).trim() : "";
    const pc = p.postal_code != null ? String(p.postal_code).trim() : "";
    const cityLine = [city, pc].filter((x) => x.length > 0).join(", ");
    if (cityLine.length > 0) {
        lines.push(cityLine);
    }
    const country = p.country != null ? String(p.country).trim() : "";
    if (country.length > 0) {
        lines.push(country);
    }

    return lines;
}

</script>
