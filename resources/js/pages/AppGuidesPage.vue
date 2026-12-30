<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('guidesList.title')">
                <template #actions>
                    <q-btn
                        color="primary"
                        icon="add"
                        :label="t('guidesList.addGuide')"
                        @click="guideModalRef?.openCreateModal()"
                    />
                </template>
            </AppPageHeader>
        </template>

        <AppEntityList>
            <AppEmptyListRow
                :rows="inService"
                :message="t(retired.length > 0 ? 'guidesList.noneInService' : 'guidesList.empty')"
            />
            <AppEntityListItem
                v-for="row in inService"
                :key="String(row.id)"
                :title="guideDisplayName(row)"
                @open="guideModalRef?.openEditModal(row)"
            >
                <template #action>
                    <q-btn flat dense no-caps color="primary" icon="archive" class="min-h-11!" :label="t('retirement.retire')"
                        :aria-label="t('common.actionNamed', { action: t('retirement.retire'), name: guideDisplayName(row) })"
                        @click="confirmRetire({ id: row.id, name: guideDisplayName(row) })" />
                </template>
            </AppEntityListItem>
        </AppEntityList>

        <AppRetiredList :rows="retired" @open="openRetired" @put-back="putBack" />

        <AppGuideUpsertModal ref="guideModalRef" />
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useLiveQuery } from "../composables/useLiveQuery";
import { eq } from "@tanstack/db";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { liveQueryRows, rowsSoFar } from "../powersync/live-query-casts";
import type { GuideOutput } from "../powersync/guides.collection";
import { useRetirement } from "../composables/useRetirement";
import AppEntityIndexPageLayout from "../layouts/AppEntityIndexPageLayout.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppEntityList from "../components/ui/AppEntityList.vue";
import AppEntityListItem from "../components/ui/AppEntityListItem.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";
import AppRetiredList from "../components/molecules/AppRetiredList.vue";
import AppGuideUpsertModal from "../components/organisms/AppGuideUpsertModal.vue";

const powersync = getAppPowerSyncContext();
const { t } = useI18n();
const { confirmRetire, putBack } = useRetirement("guides");
const guidesCollection = powersync.collections.guides;
const activeProgramIdRef = powersync.activeProgramIdRef;

const { data: guidesRaw } = useLiveQuery(
    (queryBuilder) => {
        const col = guidesCollection.value;
        const pid = activeProgramIdRef.value.trim();
        if (!col || pid.length === 0) {
            return undefined;
        }
        return queryBuilder
            .from({ g: col })
            .where(({ g }) => eq(g.program_id, pid))
            .orderBy(({ g }) => g.name, "asc");
    },
    [guidesCollection, activeProgramIdRef],
);

const guides = computed(() => liveQueryRows<GuideOutput>(guidesRaw.value));
const inService = computed(() => guides.value && guides.value.filter(({ retired_at }) => retired_at == null));
const retired = computed(() =>
    rowsSoFar(guides.value)
        .filter(({ retired_at }) => retired_at != null)
        .map((row) => ({ id: row.id, name: guideDisplayName(row) })),
);

const guideModalRef = ref<InstanceType<typeof AppGuideUpsertModal> | null>(
    null,
);

function guideDisplayName(row: GuideOutput): string {
    const n = row.name;
    if (n == null || String(n).trim().length === 0) {
        return t("guidesList.untitled");
    }
    return String(n).trim();
}

function openRetired(id: string): void {
    const row = guides.value?.find((guide) => guide.id === id);
    if (row !== undefined) {
        guideModalRef.value?.openEditModal(row);
    }
}
</script>
