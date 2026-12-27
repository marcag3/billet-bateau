<template>
    <div class="relative-position" :class="!ready && 'min-h-[50vh]'">
        <AppAlertBanner v-if="!ready && failed" variant="error" role="alert">
            <div class="text-weight-medium">
                {{ t("sync.startFailed.title") }}
            </div>
            <div>
                {{
                    needsReload
                        ? t("sync.startFailed.missingScriptHint")
                        : hasRetried
                          ? t("sync.startFailed.reloadHint")
                          : t("sync.startFailed.retryHint")
                }}
            </div>
            <div>{{ t("sync.startFailed.keepDataHint") }}</div>
            <template #action>
                <q-btn
                    v-if="needsReload || hasRetried"
                    flat
                    color="negative"
                    :label="t('sync.startFailed.reload')"
                    @click="reloadApp"
                />
                <q-btn
                    v-if="!needsReload"
                    flat
                    color="negative"
                    :label="t('sync.startFailed.retry')"
                    @click="onRetry"
                />
            </template>
        </AppAlertBanner>
        <q-inner-loading
            v-else-if="!ready && hasLoadingCopy"
            :showing="true"
        >
            <div class="column items-center gap-2 px-4">
                <q-spinner color="primary" size="42px" />
                <div
                    v-if="loadingTitle != null && loadingTitle !== ''"
                    class="text-subtitle1 text-center"
                >
                    {{ loadingTitle }}
                </div>
                <div
                    v-if="loadingSubcopy != null && loadingSubcopy !== ''"
                    class="text-caption text-grey-9 text-center"
                >
                    {{ loadingSubcopy }}
                </div>
            </div>
        </q-inner-loading>
        <q-inner-loading v-else-if="!ready" :showing="true" />
        <slot v-if="ready" />
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import AppAlertBanner from "./AppAlertBanner.vue";

const props = withDefaults(
    defineProps<{
        ready?: boolean;
        loadingTitle?: string;
        loadingSubcopy?: string;
        /** The start failed: shows what to do instead of the loading. */
        failed?: boolean;
        /** The failure is of a script that did not load: another try in the same page would fail too. */
        needsReload?: boolean;
    }>(),
    {
        ready: false,
        loadingTitle: "",
        loadingSubcopy: "",
        failed: false,
        needsReload: false,
    },
);

const emit = defineEmits<{
    retry: [];
}>();

const { t } = useI18n();

/** A failure that survives a retry may need a reload, which an installed app has no button for. */
const hasRetried = ref(false);

const hasLoadingCopy = computed(
    () =>
        (props.loadingTitle != null && props.loadingTitle !== "") ||
        (props.loadingSubcopy != null && props.loadingSubcopy !== ""),
);

function onRetry(): void {
    hasRetried.value = true;
    emit("retry");
}

function reloadApp(): void {
    window.location.reload();
}
</script>
