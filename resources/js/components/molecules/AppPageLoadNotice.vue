<template>
    <div v-if="pageLoadFailure !== null" ref="root">
        <AppLoadFailureNotice
            :error="pageLoadFailure.error"
            :stale-message="isServerUnreachable(pageLoadFailure.error) ? t('connection.nextPageNeedsIt') : ''"
            :fallback="t('connection.nextPageFailed')"
            :is-retrying="isRetrying"
            @retry="openPage(pageLoadFailure.address)"
        />
    </div>
</template>

<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { pageLoadFailure } from '../../pwa';
import { isServerUnreachable } from '../../services/http.client';
import AppLoadFailureNotice from './AppLoadFailureNotice.vue';

/** Says, above the page that is still shown, that the one asked for did not open. */
const { t } = useI18n();
const router = useRouter();
const root = useTemplateRef<HTMLElement>('root');
const isRetrying = ref(false);

/** The link that was clicked may be far down the page. */
watch(pageLoadFailure, () => root.value?.scrollIntoView({ block: 'center' }), { flush: 'post' });

async function openPage(address: string): Promise<void> {
    isRetrying.value = true;
    try {
        await router.push(address);
    } catch {
        // `pageLoadFailure` has the reason.
    } finally {
        isRetrying.value = false;
    }
}
</script>
