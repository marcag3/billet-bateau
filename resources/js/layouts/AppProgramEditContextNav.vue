<template>
    <Teleport
        :to="teleportTo"
        :disabled="teleportDisabled"
        :key="teleportTargetKey"
    >
        <template v-if="programId.length > 0">
            <AppProgramNavItem
                key="program-edit"
                icon="edit"
                :label="t('programsList.editProgram')"
                :to="{ name: 'programs.edit', params: { programId } }"
                exact
            />
            <AppProgramNavItem
                v-if="isOwner"
                key="program-members"
                icon="people"
                :label="t('programsMembers.navLabel')"
                :to="{ name: 'programs.members', params: { programId } }"
                exact
            />
            <AppProgramNavItem
                key="boats"
                icon="directions_boat"
                :label="t('common.boats')"
                :to="{ name: 'boats.list', params: { programId } }"
                exact
            />
            <AppProgramNavItem
                key="guides"
                icon="groups"
                :label="t('common.guides')"
                :to="{ name: 'guides.list', params: { programId } }"
                exact
            />
            <AppProgramNavItem
                key="products"
                icon="inventory_2"
                :label="t('common.products')"
                :to="{ name: 'products.list', params: { programId } }"
                exact
            />
            <AppProgramNavItem
                key="ticket-types"
                icon="confirmation_number"
                :label="t('common.ticketTypes')"
                :to="{ name: 'ticket-types.list', params: { programId } }"
                exact
            />
            <AppProgramNavItem
                key="template-days"
                icon="architecture"
                :label="t('common.templateDays')"
                :to="{ name: 'template-days.list', params: { programId } }"
                exact
            />
            <AppProgramNavItem
                key="trips"
                icon="calendar_month"
                :label="t('common.trips')"
                :to="{ name: 'trips', params: { programId } }"
                exact
            />
        </template>
    </Teleport>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n";
import { useCurrentProgramMembershipRole } from "../composables/useCurrentProgramMembershipRole";
import AppProgramNavItem from "../components/molecules/AppProgramNavItem.vue";
import { useAppProgramMainNavTeleport } from "../utilities/app-layout-nav";

const route = useRoute();
const { t } = useI18n();

const { teleportTo, teleportDisabled, teleportTargetKey } =
    useAppProgramMainNavTeleport();

const programId = computed(() => String(route.params.programId ?? "").trim());

const { isOwner } = useCurrentProgramMembershipRole(programId);
</script>
