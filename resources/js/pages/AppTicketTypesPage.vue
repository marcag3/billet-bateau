<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('ticketTypesList.title')">
                <template #actions>
                    <q-btn color="primary" icon="add" :label="t('ticketTypesList.addType')"
                        @click="ticketTypeModalRef?.openCreateModal()" />
                </template>
            </AppPageHeader>
        </template>

        <AppEntityList>
            <AppEmptyListRow :rows="ticketTypeRows" :message="t('ticketTypesList.empty')" />
            <AppEntityListItem
                v-for="row in ticketTypeRows"
                :key="String(row.id)"
                :title="String(row.title ?? '')"
                :caption="summaryLine(row)"
                :no-delete="deletionBlockOf(String(row.id)) === undefined"
                :deletion-block="deletionReason(String(row.id))"
                @open="ticketTypeModalRef?.openEditModal(row)"
                @delete="confirmDelete(row)"
            />
        </AppEntityList>

        <AppTicketTypeUpsertModal ref="ticketTypeModalRef" />
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { deleteUnused } from "../powersync/deletions";
import { liveQueryRows } from "../powersync/live-query-casts";
import type { TicketTypeOutput } from "../powersync/ticket-types.collection";
import { formatTicketTypePrice } from "../utilities/ticket-type-display";

import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useChangeAnnouncement } from "../composables/useChangeAnnouncement";
import { useDeletionBlocks } from "../composables/useDeletionBlocks";
import { useProgramTicketTypes } from "../composables/useProgramTicketTypes";
import AppEntityIndexPageLayout from "../layouts/AppEntityIndexPageLayout.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppEntityList from "../components/ui/AppEntityList.vue";
import AppEntityListItem from "../components/ui/AppEntityListItem.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";
import AppTicketTypeUpsertModal from "../components/organisms/AppTicketTypeUpsertModal.vue";

const powersync = getAppPowerSyncContext();

const { t, locale } = useI18n();
const { confirm } = useConfirmDialog();
const { saveAndAnnounce } = useChangeAnnouncement();
const { deletionBlockOf } = useDeletionBlocks("ticket_types");

function deletionReason(id: string): string | undefined {
    const block = deletionBlockOf(id);
    return block ? t(block) : undefined;
}

const { data: ticketTypes } = useProgramTicketTypes(powersync.activeProgramIdRef);

const ticketTypeRows = computed(() =>
    liveQueryRows<TicketTypeOutput>(ticketTypes.value),
);

const ticketTypeModalRef = ref<InstanceType<
    typeof AppTicketTypeUpsertModal
> | null>(null);

/**
 * @param {TicketTypeOutput} row
 * @returns {string}
 */
function summaryLine(row: TicketTypeOutput): string {
    const parts = [formatTicketTypePrice(row, locale.value, t)];
    const min = Number(row.min_per_purchase ?? 0);
    const max = row.max_per_purchase;
    if (max === null || max === undefined) {
        parts.push(
            t("ticketTypesList.summaryMinMaxUnlimited", { min: String(min) }),
        );
    } else {
        parts.push(
            t("ticketTypesList.summaryMinMax", {
                min: String(min),
                max: String(max),
            }),
        );
    }

    const dependsOnId = String(row.depends_on_ticket_type_id ?? "").trim();
    const maxPerReference = row.max_per_reference_ticket;
    if (dependsOnId.length > 0 && maxPerReference != null) {
        const referenceTitle = ticketTypes.value
            ?.find((candidate) => String(candidate.id ?? "") === dependsOnId)
            ?.title;
        parts.push(
            t("ticketTypesList.summaryDependency", {
                max: String(maxPerReference),
                reference: String(referenceTitle ?? t("common.unknownTicketType")),
            }),
        );
    }

    return parts.join(" · ");
}

/**
 * @param {TicketTypeOutput} row
 * @returns {void}
 */
function confirmDelete(row: TicketTypeOutput): void {
    confirm({
        title: t("ticketTypesList.deleteConfirmTitle"),
        message: t("ticketTypesList.deleteConfirmMessage", {
            title: String(row.title ?? ""),
        }),
        okLabel: t("common.delete"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            await saveAndAnnounce(() => deleteUnused("ticket_types", String(row.id)), {
                kind: "deleted",
                done: t("ticketTypesList.deleted"),
                errorGeneric: t("ticketTypesList.errorGeneric"),
            });
        },
    });
}
</script>
