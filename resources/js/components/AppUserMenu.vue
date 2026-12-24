<template>
    <q-btn-dropdown
        v-if="authStore.isAuthenticated"
        flat
        dense
        no-caps
        class="min-h-11! min-w-11!"
        :class="[
            onDarkHeader && 'text-white/92',
            isPhone ? '[&_.q-icon]:hidden!' : 'ml-2',
        ]"
        :aria-label="t('profile.userMenuNamed', { name: displayName })"
    >
        <template #label>
            <div class="row items-center no-wrap gap-2">
                <q-avatar
                    aria-hidden="true"
                    size="28px"
                    :color="onDarkHeader ? 'white' : 'primary'"
                    :text-color="onDarkHeader ? 'primary' : 'white'"
                    font-size="12px"
                >
                    <!-- Drawn by the style: as a text, the initials would belong to the visible label, which the name must repeat. -->
                    <span class="before:content-[attr(data-initials)]" :data-initials="userInitials" />
                </q-avatar>
                <span v-if="!isPhone" class="truncate max-w-32 md:max-w-48">{{ displayName }}</span>
            </div>
        </template>

        <div v-if="isPhone" class="px-4 pt-3 pb-1 font-semibold wrap-anywhere">
            {{ displayName }}
        </div>
        <q-list :dense="!isPhone" tag="ul">
            <li>
                <q-item v-close-popup clickable :to="{ name: 'profile' }">
                    <q-item-section avatar>
                        <q-icon name="person" />
                    </q-item-section>
                    <q-item-section>{{ t("profile.title") }}</q-item-section>
                </q-item>
            </li>
            <li>
                <q-item v-close-popup clickable @click="disconnect">
                    <q-item-section avatar>
                        <q-icon name="logout" />
                    </q-item-section>
                    <q-item-section>{{ t("common.disconnect") }}</q-item-section>
                </q-item>
            </li>
        </q-list>
    </q-btn-dropdown>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useQuasar } from "quasar";
import { useAuthStore } from "../store/auth.store";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { useConfirmDialog } from "../composables/useConfirmDialog";

withDefaults(
    defineProps<{
        /** White text for the elevated app admin header. */
        onDarkHeader?: boolean;
    }>(),
    {
        onDarkHeader: false,
    },
);

const { t } = useI18n();
const router = useRouter();
const $q = useQuasar();
const authStore = useAuthStore();

/** Below 600px, the header only has room for the avatar: the name moves into the menu. */
const isPhone = computed(() => $q.screen.lt.sm);

const displayName = computed(() => {
    const name = authStore.user?.name?.trim();
    if (name) {
        return name;
    }

    const email = authStore.user?.email?.trim();
    if (email) {
        return email;
    }

    return t("profile.title");
});

const userInitials = computed(() => {
    const name = authStore.user?.name?.trim();
    if (name) {
        const parts = name.split(/\s+/).filter(Boolean);
        if (parts.length >= 2) {
            return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
        }

        return (parts[0]?.slice(0, 2) ?? "").toUpperCase();
    }

    const email = authStore.user?.email?.trim();
    if (email) {
        return (email.split("@")[0]?.slice(0, 2) ?? "").toUpperCase();
    }

    return "?";
});

const powersync = getAppPowerSyncContext();
const { confirm } = useConfirmDialog();

async function signOut(): Promise<void> {
    await authStore.logout();
    await router.replace({ name: "login" });
}

function disconnect(): void {
    const pendingCount = powersync.outboxPendingCount.value;
    if (pendingCount <= 0) {
        void signOut();
        return;
    }

    confirm({
        title: t("common.disconnect"),
        message: t("common.disconnectUnsentChanges", { count: pendingCount }, pendingCount),
        okLabel: t("common.disconnect"),
        cancelLabel: t("common.stayConnected"),
        isDestructive: true,
        onOk: signOut,
    });
}
</script>
