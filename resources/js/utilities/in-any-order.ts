/** Ids to compare, where only which ones are chosen counts: choosing one again puts it last. */
export function inAnyOrder(ids: readonly string[]): string[] {
    return [...ids].sort();
}
