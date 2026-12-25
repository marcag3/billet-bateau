/** Same limit as `ImageUpload::MAX_SIZE_BYTES` on the server, for the file sent: a crop makes the original smaller. */
export const IMAGE_MAX_SIZE_BYTES = 12 * 1024 * 1024;

/**
 * Normalizes q-file v-model to a File[].
 * @param {File | File[] | null | undefined} value
 * @returns {File[]}
 */
export function normalizeImageFiles(value) {
    if (value == null) {
        return [];
    }
    if (Array.isArray(value)) {
        return value.filter((f) => f instanceof File);
    }
    return value instanceof File ? [value] : [];
}
