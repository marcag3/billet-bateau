<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('productsList.title')">
                <template #actions>
                    <q-btn color="primary" icon="add" :label="t('productsList.addProduct')"
                        @click="productModalRef?.openCreateModal()" />
                </template>
            </AppPageHeader>
        </template>

        <AppEntityList>
            <AppEmptyListRow :rows="products" :message="t('productsList.empty')" />
            <AppEntityListItem
                v-for="row in products"
                :key="String(row.id)"
                :title="productTitle(row)"
                :caption="productSummary(row)"
                :no-delete="deletionBlockOf(String(row.id)) === undefined"
                :deletion-block="deletionReason(String(row.id))"
                @open="productModalRef?.openEditModal(row)"
                @delete="confirmDelete(row)"
            >
                <template v-if="productImageUrl(row).length > 0" #avatar>
                    <q-avatar rounded size="48px">
                        <q-img :src="productImageUrl(row)" ratio="1" fit="cover" :alt="t('productsList.image')" />
                    </q-avatar>
                </template>
            </AppEntityListItem>
        </AppEntityList>

        <AppProductUpsertModal ref="productModalRef" />
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useLiveQuery } from "../composables/useLiveQuery";
import { eq } from "@tanstack/db";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { deleteUnused } from "../powersync/deletions";
import type { ProductOutput } from "../powersync/products.collection";
import { liveQueryRows } from "../powersync/live-query-casts";
import { mediaObjectPublicUrl } from "../utilities/media-url";
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useChangeAnnouncement } from "../composables/useChangeAnnouncement";
import { useDeletionBlocks } from "../composables/useDeletionBlocks";
import AppEntityIndexPageLayout from "../layouts/AppEntityIndexPageLayout.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppEntityList from "../components/ui/AppEntityList.vue";
import AppEntityListItem from "../components/ui/AppEntityListItem.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";
import AppProductUpsertModal from "../components/organisms/AppProductUpsertModal.vue";

interface ProductListRow extends ProductOutput {
    boatTypeName?: string | null;
    waterRouteName?: string | null;
}

const powersync = getAppPowerSyncContext();
const { t } = useI18n();
const { confirm } = useConfirmDialog();
const { saveAndAnnounce } = useChangeAnnouncement();
const { deletionBlockOf } = useDeletionBlocks("products");

function deletionReason(id: string): string | undefined {
    const block = deletionBlockOf(id);
    return block ? t(block) : undefined;
}

const productsCollection = powersync.collections.products;
const boatTypesCollection = powersync.collections.boat_types;
const waterRoutesCollection = powersync.collections.water_routes;

const { data: productsRaw } = useLiveQuery(
    (queryBuilder) => {
        const col = productsCollection.value;
        const btCol = boatTypesCollection.value;
        const wrCol = waterRoutesCollection.value;
        const pid = powersync.activeProgramIdRef.value.trim();
        if (!col || !btCol || !wrCol || pid.length === 0) {
            return undefined;
        }
        return queryBuilder
            .from({ p: col })
            .leftJoin({ bt: btCol }, ({ p, bt }) => eq(p.boat_type_id, bt.id))
            .leftJoin({ wr: wrCol }, ({ p, wr }) => eq(p.water_route_id, wr.id))
            .where(({ p }) => eq(p.program_id, pid))
            .orderBy(({ p }) => p.id, "desc")
            .select(({ p, bt, wr }) => ({
                ...p,
                boatTypeName: bt.name,
                waterRouteName: wr.name,
            }));
    },
    [
        productsCollection,
        boatTypesCollection,
        waterRoutesCollection,
        powersync.activeProgramIdRef,
    ],
);

const products = computed(() => liveQueryRows<ProductListRow>(productsRaw.value));

const productModalRef = ref<InstanceType<typeof AppProductUpsertModal> | null>(null);

function productTitle(row: ProductListRow): string {
    const name = String(row.name ?? "").trim();
    if (name.length === 0) {
        return t("productsList.untitled");
    }
    return name;
}

function productImageUrl(row: ProductListRow): string {
    const key = row.banner_object_key;
    return mediaObjectPublicUrl(
        key == null || String(key).trim() === "" ? null : String(key),
    );
}

function productSummary(row: ProductListRow): string {
    const parts: string[] = [];
    if (row.capacity != null && Number.isFinite(Number(row.capacity))) {
        parts.push(t("seats.capacity", { cap: Number(row.capacity) }));
    } else {
        parts.push(t("productsList.capacityUnknown"));
    }

    if (row.boatTypeName != null && String(row.boatTypeName).trim() !== "") {
        parts.push(
            t("productsList.boatTypeSummary", {
                value: String(row.boatTypeName),
            }),
        );
    }

    if (row.waterRouteName != null && String(row.waterRouteName).trim() !== "") {
        parts.push(
            t("productsList.waterRouteSummary", {
                value: String(row.waterRouteName),
            }),
        );
    }

    return parts.join(" · ");
}

function confirmDelete(row: ProductListRow): void {
    confirm({
        title: t("productsList.deleteConfirmTitle"),
        message: t("productsList.deleteConfirmMessage", {
            name: productTitle(row),
        }),
        okLabel: t("common.delete"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            await saveAndAnnounce(() => deleteUnused("products", String(row.id)), {
                kind: "deleted",
                done: t("productsList.deleted"),
                errorGeneric: t("productsList.errorGeneric"),
            });
        },
    });
}
</script>
