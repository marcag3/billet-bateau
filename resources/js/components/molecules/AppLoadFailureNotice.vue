<template>
    <div ref="root">
        <!-- The banner of Quasar is one alert with its button: only the text is read here, again after each failure. -->
        <AppAlertBanner :variant="isUnreachable ? 'warning' : 'error'" role="none">
            <div :key="failureCount" role="alert">
                <template v-if="staleMessage.length > 0">{{ staleMessage }}</template>
                <template v-else-if="isUnreachable">
                    <div class="text-weight-medium">{{ t('connection.pageNeedsIt') }}</div>
                    <div>{{ t('connection.pageLoadsOnReturn') }}</div>
                </template>
                <template v-else>{{ describeError(error, fallback) }}</template>
            </div>
            <template #action>
                <q-btn
                    flat
                    no-caps
                    color="primary"
                    class="min-h-11!"
                    :label="t('connection.retry')"
                    :loading="isRetrying"
                    @click="emit('retry')"
                />
            </template>
        </AppAlertBanner>
    </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { isServerUnreachable } from '../../services/http.client';
import { describeError } from '../../utilities/describe-error';
import { moveFocusToPageTitle } from '../../utilities/focus-after-removal';
import AppAlertBanner from '../ui/AppAlertBanner.vue';

/** Stands in for what only the server knows, as long as it could not be loaded. See `useServerLoad()`. */
const props = withDefaults(
    defineProps<{
        error: unknown;
        /** What failed, when the server answered with an error of its own. */
        fallback: string;
        isRetrying?: boolean;
        /** In place of the usual text when a connection is missing, such as for a page that shows what it loaded before. */
        staleMessage?: string;
    }>(),
    {
        isRetrying: false,
        staleMessage: '',
    },
);

const emit = defineEmits<{ retry: [] }>();

const { t } = useI18n();
const root = useTemplateRef<HTMLElement>('root');
const failureCount = ref(0);

const isUnreachable = computed(() => isServerUnreachable(props.error));

watch(
    () => props.error,
    () => {
        failureCount.value += 1;
    },
);

onBeforeUnmount(() => {
    if (root.value !== null) {
        moveFocusToPageTitle(root.value);
    }
});
</script>
