import {
    dismissAllUploadNotices,
    dismissUploadNotice,
    isUploadNoticesDialogOpen,
    uploadNotices,
} from "../powersync/upload-notices";

export function useUploadNotices() {
    return {
        notices: uploadNotices,
        isListOpen: isUploadNoticesDialogOpen,
        openList: (): void => {
            isUploadNoticesDialogOpen.value = true;
        },
        dismiss: dismissUploadNotice,
        dismissAll: dismissAllUploadNotices,
    };
}
