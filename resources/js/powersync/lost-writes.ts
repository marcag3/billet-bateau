import { Notify } from "quasar";
import { i18n } from "../utilities/i18n";

/**
 * Says that unsent writes were erased with the data of the previous account. Stays until closed.
 *
 * @param count
 */
export function announceLostWrites(count: number): void {
    if (count === 0) {
        return;
    }

    Notify.create({
        type: "warning",
        timeout: 0,
        message: i18n.global.t("sync.lostWrites", { count }, count),
        actions: [{ label: i18n.global.t("common.close"), color: "dark" }],
    });
}
