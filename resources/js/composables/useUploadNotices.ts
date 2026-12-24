import { computed } from "vue";
import { outboxPendingCount } from "../powersync/powersync-runtime-state";
import { syncHealthSnapshot } from "../powersync/sync-health-state";
import {
    dismissAllUploadNotices,
    dismissUploadNotice,
    isUploadNoticesDialogOpen,
    uploadNotices,
} from "../powersync/upload-notices";
import { uploadQueueBlock } from "../powersync/upload-queue-block";

export function useUploadNotices() {
    /** The queue is blocked only while the server answers: an offline device simply waits. */
    const visibleBlock = computed(() =>
        uploadQueueBlock.value?.serverAnswered === true &&
        syncHealthSnapshot.value.browserOnline &&
        outboxPendingCount.value > 0
            ? uploadQueueBlock.value
            : null,
    );

    return {
        notices: uploadNotices,
        visibleBlock,
        isListOpen: isUploadNoticesDialogOpen,
        openList: (): void => {
            isUploadNoticesDialogOpen.value = true;
        },
        dismiss: dismissUploadNotice,
        dismissAll: dismissAllUploadNotices,
    };
}
