<template>
    <q-dialog v-model="isListOpen" :maximized="$q.screen.lt.sm" aria-labelledby="upload-notices-title">
        <q-card class="full-width" style="max-width: 600px">
            <q-card-section class="row items-center no-wrap pb-0">
                <h2 id="upload-notices-title" class="text-h6 m-0">{{ t('sync.notices.title') }}</h2>
                <q-space />
                <q-btn v-close-popup flat round dense icon="close" :aria-label="t('sync.notices.close')" />
            </q-card-section>

            <q-card-section v-if="notices.length > 0" class="pb-0">{{ t('sync.notices.intro') }}</q-card-section>

            <q-list separator role="list" aria-live="polite" aria-labelledby="upload-notices-title">
                <AppUploadNoticeItem v-for="notice in notices" :key="notice.id" :notice="notice"
                    @dismiss="dismiss(notice.id)" />
                <AppEmptyListRow :show="notices.length === 0" role="listitem" :message="t('sync.notices.empty')" />
            </q-list>

            <q-card-actions v-if="notices.length > 1" align="right">
                <q-btn flat no-caps color="primary" :label="t('sync.notices.dismissAll')" @click="onDismissAll" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { useQuasar } from 'quasar';
import { useI18n } from 'vue-i18n';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { useUploadNotices } from '../../composables/useUploadNotices';
import AppUploadNoticeItem from '../molecules/AppUploadNoticeItem.vue';
import AppEmptyListRow from '../ui/AppEmptyListRow.vue';

const $q = useQuasar();
const { t } = useI18n();
const { confirm } = useConfirmDialog();
const { notices, isListOpen, dismiss, dismissAll } = useUploadNotices();

function onDismissAll(): void {
    confirm({
        title: t('sync.notices.dismissAll'),
        message: t('sync.notices.dismissAllConfirm'),
        okLabel: t('sync.notices.dismissAll'),
        cancelLabel: t('sync.notices.keepAll'),
        isDestructive: true,
        onOk: dismissAll,
    });
}
</script>
