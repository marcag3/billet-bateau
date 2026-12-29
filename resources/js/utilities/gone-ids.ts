/**
 * The chosen ids that no row has anymore.
 *
 * @param existingIds None when the rows are not loaded: nothing is then known to be gone.
 */
export function goneIds(ids: readonly string[], existingIds: readonly string[] | null | undefined): string[] {
    return existingIds == null ? [] : ids.filter((id) => !existingIds.includes(id));
}
