<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('templateDaysList.title')">
                <template #actions>
                    <q-btn color="primary" icon="add" :label="t('templateDaysList.addTemplateDay')" :to="{
                        name: 'template-days.create',
                        params: { programId },
                    }" />
                </template>
            </AppPageHeader>
        </template>

        <AppEntityList>
            <AppEmptyListRow :rows="templateDayRows" :message="t('templateDaysList.empty')" />
            <AppEntityListItem
                v-for="td in templateDayRows"
                :key="String(td.id)"
                :title="td.name ?? t('templateDaysList.untitled')"
                :to="{
                    name: 'template-days.edit',
                    params: { programId, templateDayId: String(td.id) },
                }"
                @delete="confirmDeleteTemplateDay(td)"
            />
        </AppEntityList>
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useChangeAnnouncement } from "../composables/useChangeAnnouncement";
import { useLiveQuery } from "../composables/useLiveQuery";
import { eq } from "@tanstack/db";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { writeLocally } from "../powersync/local-writes";

const powersync = getAppPowerSyncContext();
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { liveQueryRows } from "../powersync/live-query-casts";
import type { TemplateDayOutput } from "../powersync/template-days.collection";
import AppEntityIndexPageLayout from "../layouts/AppEntityIndexPageLayout.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppEntityList from "../components/ui/AppEntityList.vue";
import AppEntityListItem from "../components/ui/AppEntityListItem.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";

const { t } = useI18n();
const route = useRoute();
const { confirm } = useConfirmDialog();
const { saveAndAnnounce } = useChangeAnnouncement();
const templateDaysCollection = powersync.collections.template_days;

const { data: templateDays } = useLiveQuery(
    (queryBuilder) => {
        const col = templateDaysCollection.value;
        const pid = powersync.activeProgramIdRef.value.trim();
        if (!col || pid.length === 0) return undefined;
        return queryBuilder
            .from({ td: col })
            .where(({ td }) => eq(td.program_id, pid))
            .orderBy(({ td }) => td.id, "desc");
    },
    [templateDaysCollection, powersync.activeProgramIdRef],
);

const programId = computed(() => String(route.params.programId ?? "").trim());

const templateDayRows = computed(() =>
    liveQueryRows<TemplateDayOutput>(templateDays.value),
);

function confirmDeleteTemplateDay(td: TemplateDayOutput) {
    const name = String(td.name ?? t("templateDaysList.untitled"));
    confirm({
        title: t("templateDaysList.deleteConfirmTitle"),
        message: t("templateDaysList.deleteConfirmMessage", { name }),
        okLabel: t("common.delete"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            await saveAndAnnounce(
                () => writeLocally("template_days", (templateDays) => templateDays.delete(String(td.id))),
                {
                    kind: "deleted",
                    done: t("templateDaysList.deleted"),
                    errorGeneric: t("templateDaysList.errorGeneric"),
                },
            );
        },
    });
}
</script>
