<template>
    <Teleport
        :to="teleportTo"
        :disabled="teleportDisabled"
        :key="teleportTargetKey"
    >
        <template v-if="programId.length > 0">
            <AppProgramNavItem
                key="control-home"
                icon="dashboard"
                :label="t('programsList.controlPanel')"
                :to="controlContextNamedRoute(route, 'programs.control')"
                exact
            />
            <AppProgramNavItem
                key="control-voyages"
                icon="sailing"
                :label="t('programsControlAdmin.voyagesNav')"
                :to="controlContextNamedRoute(route, 'control.voyages.list')"
            />
            <AppProgramNavItem
                key="control-bookings"
                icon="confirmation_number"
                :label="t('programsControlAdmin.bookingsNav')"
                :to="controlContextNamedRoute(route, 'control.bookings.list')"
            />
            <AppProgramNavItem
                key="control-attendance"
                icon="how_to_reg"
                :label="t('programsAttendance.nav')"
                :to="controlContextNamedRoute(route, 'control.attendance')"
            />
        </template>
    </Teleport>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";
import { useI18n } from "vue-i18n";
import AppProgramNavItem from "../components/molecules/AppProgramNavItem.vue";
import { useAppProgramMainNavTeleport } from "../utilities/app-layout-nav";
import { controlContextNamedRoute } from "../utilities/control-context-route";

const route = useRoute();
const { t } = useI18n();

const { teleportTo, teleportDisabled, teleportTargetKey } =
    useAppProgramMainNavTeleport();

const programId = computed(() => String(route.params.programId ?? "").trim());
</script>
