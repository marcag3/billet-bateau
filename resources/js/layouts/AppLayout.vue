<template>
    <q-layout view="lHh LpR fFf">
        <q-header elevated reveal class="bg-[linear-gradient(180deg,color-mix(in_srgb,var(--q-primary)_90%,white)_90%,var(--q-secondary))] text-white">
            <q-toolbar class="gap-2 max-[600px]:gap-0 max-[600px]:px-1! w-full max-w-none m-0 box-border">
                <q-btn v-if="showSideNav && $q.screen.lt.md" flat dense round icon="menu"
                    class="min-h-11! min-w-11!"
                    :aria-label="t('common.mainMenu')" @click="leftDrawerOpen = !leftDrawerOpen" />
                <q-toolbar-title class="app-toolbar-title flex items-center min-w-0 max-[600px]:px-1!">
                    <q-btn-dropdown v-if="showAppNav && hasSelectedProgram" ref="contextSwitcher" flat dense auto-close
                        color="white" class="min-h-11! max-w-full" menu-anchor="bottom start" menu-self="top start"
                        :aria-label="t('common.switchWorkspaceContextNamed', { name: currentContextLabel })">
                        <template #label>
                            <span class="min-w-0 truncate">{{ currentContextLabel }}</span>
                        </template>
                        <AppProgramContextList :options="contextSwitcherOptions" :current="currentContext"
                            @select="onSwitchContext" />
                    </q-btn-dropdown>
                </q-toolbar-title>

                <AppSyncToolbarMenu v-if="authStore.canAccessProtectedRoute()" />

                <AppLanguageSwitcher on-dark-header class="min-h-11! min-w-11! max-[600px]:ml-0" />

                <AppUserMenu on-dark-header />

            </q-toolbar>
        </q-header>

        <q-drawer v-if="showSideNav" v-model="leftDrawerOpen" show-if-above bordered :width="260" class="bg-white column no-wrap">
            <AppCaptionedImage :src="workspaceProgramBannerUrl" height="150px" class="col-auto">
                <div class="text-weight-bold text-base leading-tight">
                    {{ workspaceProgramName }}
                </div>
            </AppCaptionedImage>
            <q-scroll-area class="col" style="border-right: 1px solid #ddd">
                <q-item v-ripple clickable class="mt-2 font-semibold text-primary" @click="backToPrograms">
                    <q-item-section avatar>
                        <q-icon name="arrow_back" />
                    </q-item-section>
                    <q-item-section>{{
                        t("common.backToPrograms")
                        }}</q-item-section>
                </q-item>

                <q-separator class="mt-2" />

                <template v-if="$q.screen.lt.md">
                    <nav class="pb-2" aria-labelledby="app-context-nav-title">
                        <q-item-label caption class="px-4 pt-3 pb-1">
                            <span id="app-context-nav-title">{{ t("common.switchWorkspaceContext") }}</span>
                        </q-item-label>
                        <AppProgramContextList :options="contextSwitcherOptions" :current="currentContext"
                            @select="switchContextFromDrawer" />
                    </nav>

                    <q-separator />
                </template>

                <nav :aria-label="t('common.programPages')">
                    <ul
                        :id="APP_PROGRAM_MAIN_NAV_TELEPORT_ID"
                        ref="programMainNavTarget"
                        class="py-2 [&_.app-nav-item--active]:bg-[color-mix(in_srgb,var(--q-primary)_10%,transparent)] [&_.app-nav-item--active]:font-semibold [&_.app-nav-item--active]:border-l-[3px]"
                    />
                </nav>
            </q-scroll-area>
        </q-drawer>

        <q-page-container class="app-page-container">
            <AppAlertBanner v-if="syncHealth.asksToSignIn" variant="warning" class="m-4">
                {{
                    authStore.authErrorMessage ||
                    t("auth.sessionExpiredAfterReconnect")
                }}
                <template #action>
                    <q-btn flat color="primary" :label="t('common.reauthenticate')" @click="goToLogin" />
                </template>
            </AppAlertBanner>

            <AppAlertBanner v-if="authStore.sessionDeadline" variant="warning" class="m-4">
                {{
                    t("auth.sessionLimit.warning", {
                        deadline: formatLastSyncedAt(new Date(authStore.sessionDeadline), locale),
                    })
                }}
            </AppAlertBanner>

            <AppFailedListsNotice class="m-4" />

            <AppPageLoadNotice class="m-4" />

            <router-view v-if="!isPageClosed" />
        </q-page-container>
    </q-layout>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useQuasar, type QBtnDropdown } from "quasar";
import { useAuthStore } from "../store/auth.store";
import { useAppLayoutStore } from "../store/app-layout.store";
import { formatLastSyncedAt, useSyncHealth } from "../composables/useSyncHealth";
import { useProgramWorkspaceLayout } from "../composables/useProgramWorkspaceLayout";
import type { ProgramWorkspaceContext } from "../utilities/program-workspace-context";
import {
    APP_PROGRAM_MAIN_NAV_TELEPORT_ID,
    provideAppProgramMainNavTarget,
} from "../utilities/app-layout-nav";
import AppSyncToolbarMenu from "../components/AppSyncToolbarMenu.vue";
import AppLanguageSwitcher from "../components/AppLanguageSwitcher.vue";
import AppUserMenu from "../components/AppUserMenu.vue";
import AppFailedListsNotice from "../components/molecules/AppFailedListsNotice.vue";
import AppPageLoadNotice from "../components/molecules/AppPageLoadNotice.vue";
import AppProgramContextList from "../components/molecules/AppProgramContextList.vue";
import AppAlertBanner from "../components/ui/AppAlertBanner.vue";
import AppCaptionedImage from "../components/ui/AppCaptionedImage.vue";

const router = useRouter();
const $q = useQuasar();
const authStore = useAuthStore();
const layoutStore = useAppLayoutStore();
const syncHealth = useSyncHealth();
const { t, locale } = useI18n();
const leftDrawerOpen = ref(false);
const programMainNavTarget = useTemplateRef<HTMLElement>(
    "programMainNavTarget",
);
provideAppProgramMainNavTarget(programMainNavTarget);
const contextSwitcher = useTemplateRef<QBtnDropdown>("contextSwitcher");

const baseDocumentTitle = typeof document !== "undefined" ? document.title : "";

watch(
    [() => layoutStore.pageLayoutOverrides?.documentTitleKey, locale],
    ([key]) => {
        if (typeof document === "undefined") {
            return;
        }
        if (key != null && String(key).length > 0) {
            document.title = t(String(key));
        } else {
            document.title = baseDocumentTitle;
        }
    },
    { immediate: true },
);

const {
    isProgramWorkspace: hasSelectedProgram,
    workspaceProgramName,
    workspaceProgramBannerUrl,
    contextSwitcherOptions,
    currentContext,
    currentContextLabel,
    onSwitchContext,
} = useProgramWorkspaceLayout({
    t,
    leftDrawerOpen,
});

const showAppNav = computed(
    () => authStore.isAuthenticated || authStore.canAccessProtectedRoute(),
);

const showSideNav = computed(
    () => showAppNav.value && hasSelectedProgram.value,
);

/**
 * The drawer hides the item that had the focus: move it to the header button, which names the new context.
 */
async function switchContextFromDrawer(context: ProgramWorkspaceContext) {
    leftDrawerOpen.value = false;
    try {
        await onSwitchContext(context);
    } finally {
        await nextTick();
        (contextSwitcher.value?.$el as HTMLElement | undefined)?.focus();
    }
}

async function backToPrograms() {
    await router.push({ name: "programs.list" });
    if ($q.screen.lt.md) {
        leftDrawerOpen.value = false;
    }
}

/** Without waiting for the sign-in page: its script may be slow to load, and a form may ask before it is left. */
const isPageClosed = computed(
    () =>
        authStore.isPastSessionLimit &&
        router.currentRoute.value.meta.requiresAuth === true,
);

watch(isPageClosed, async (isClosed) => {
    if (isClosed) {
        await nextTick();
        await goToLogin();
    }
});

async function goToLogin() {
    await router.push({
        name: "login",
        query: {
            redirect: router.currentRoute.value.fullPath,
        },
    });
}

</script>
