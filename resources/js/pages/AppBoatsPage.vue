<template>
    <AppEntityIndexPageLayout>
        <template #header>
            <AppPageHeader :title="t('boatsList.title')">
                <template #actions>
                    <q-btn color="primary" icon="add" :label="t('boatsList.addBoat')"
                        :to="{ name: 'boats.create', params: { programId } }" />
                </template>
            </AppPageHeader>
        </template>

        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <AppEmptyListRow class="col-span-full" :rows="inService" :message="t(retired.length > 0 ? 'boatsList.noneInService' : 'boatsList.empty')" />
            <div v-for="b in inService" :key="String(b.id)">
                <q-card class="full-height">
                    <router-link class="boat-card group block full-height relative-position rounded-borders"
                        :to="{ name: 'boats.edit', params: { programId, boatId: String(b.id) } }">
                        <AppCaptionedImage :src="boatTypeBannerUrl(b)" :style="boatBannerPlaceholderStyle(b)" ratio="1"
                            class="rounded-borders text-primary">
                            <div class="text-h6">{{ boatDisplayTitle(b) }}</div>
                            <div v-if="boatTypeSubtitle(b)" class="text-subtitle2">
                                {{ boatTypeSubtitle(b) }}
                            </div>
                        </AppCaptionedImage>
                        <div class="absolute-full flex flex-center text-white text-body1 text-weight-medium text-center px-4 opacity-0 transition-opacity duration-200 bg-[var(--app-image-overlay)] pointer-events-none z-[600] group-hover:opacity-100 group-focus-visible:opacity-100"
                            aria-hidden="true">
                            {{ t("common.edit") }}
                        </div>
                    </router-link>
                </q-card>
            </div>
        </div>

        <AppRetiredList :rows="retired" @put-back="putBack" />
    </AppEntityIndexPageLayout>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useLiveQuery } from "../composables/useLiveQuery";
import { eq } from "@tanstack/db";
import { useRetirement } from "../composables/useRetirement";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { detailCollection } from "../powersync/given-up-lists";
import { joinBoatsWithBoatTypes } from "../powersync/joined-queries";
import { rowsSoFar } from "../powersync/live-query-casts";
import { mediaObjectPublicUrl } from "../utilities/media-url";
import AppEntityIndexPageLayout from "../layouts/AppEntityIndexPageLayout.vue";
import AppCaptionedImage from "../components/ui/AppCaptionedImage.vue";
import AppPageHeader from "../components/ui/AppPageHeader.vue";
import AppEmptyListRow from "../components/ui/AppEmptyListRow.vue";
import AppRetiredList from "../components/molecules/AppRetiredList.vue";

const powersync = getAppPowerSyncContext();
const { t } = useI18n();
const { putBack } = useRetirement("boats");
const route = useRoute();
const boatsCollection = powersync.collections.boats;
const boatTypesCollection = computed(() => detailCollection("boat_types"));
const activeProgramIdRef = powersync.activeProgramIdRef;

const { data: boats } = useLiveQuery(
    (queryBuilder) => {
        const col = boatsCollection.value;
        const btCol = boatTypesCollection.value;
        const pid = activeProgramIdRef.value.trim();
        if (!col || !btCol || pid.length === 0) return undefined;
        return joinBoatsWithBoatTypes(queryBuilder, col, btCol)
            .where(({ b }) => eq(b.program_id, pid))
            .orderBy(({ b }) => b.id, "desc");
    },
    [boatsCollection, boatTypesCollection, activeProgramIdRef],
);

const programId = computed(() => String(route.params.programId ?? "").trim());

const inService = computed(() => boats.value && boats.value.filter(({ retired_at }) => retired_at == null));
const retired = computed(() =>
    rowsSoFar(boats.value)
        .filter(({ retired_at }) => retired_at != null)
        .map((b) => ({
            id: String(b.id),
            name: boatDisplayTitle(b),
            to: { name: "boats.edit", params: { programId: programId.value, boatId: String(b.id) } },
        })),
);

function boatDisplayTitle(b: Record<string, unknown>): string {
    const n = b.name;
    if (n == null || String(n).trim().length === 0) {
        return t("boatsList.untitled");
    }
    return String(n).trim();
}

function boatTypeBannerUrl(b: Record<string, unknown>): string | undefined {
    const key = b.boatTypeBannerObjectKey;
    const url = mediaObjectPublicUrl(
        key == null || key === "" ? null : String(key),
    );
    return url.length > 0 ? url : undefined;
}

/** Background when there is no boat type banner (same idea as programs list). */
function boatBannerPlaceholderStyle(b: Record<string, unknown>) {
    if (boatTypeBannerUrl(b) != null) {
        return {};
    }
    return { background: "#e0e0e0" };
}

function boatTypeSubtitle(b: Record<string, unknown>): string {
    const raw = b.boatTypeName;
    if (raw == null) {
        return "";
    }
    return String(raw).trim();
}
</script>

<style scoped>
/* Same outline as in AppControlPanelTripCard.vue. */
.boat-card:focus-visible {
    outline: 2px solid var(--q-primary);
    outline-offset: 2px;
}
</style>
