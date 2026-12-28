import type { Ref } from "vue";
import { useQuasar } from "quasar";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import {
    applyTemplateDay as createTripsOfTemplateDay,
    clearDay,
    type AppliedTemplateDay,
    type ProgramDay,
} from "../powersync/day-trips";
import type { TemplateDaySlotOutput } from "../powersync/template-day-slots.collection";
import { formatSlotTime, slotTimeHm } from "../utilities/template-day-slot";
import { useChangeAnnouncement } from "./useChangeAnnouncement";
import { useConfirmDialog } from "./useConfirmDialog";
import type { ClearableTrips } from "./useTripsCalendar";

export interface TemplateDayOption {
    id: string;
    name: string;
}

/** Applies a template day to a day, or clears it, and tells staff what happened. */
export function useDayTripsActions({
    programId,
    timezone,
    dateLocale,
    dayLabel,
}: {
    programId: Readonly<Ref<string>>;
    timezone: Readonly<Ref<string>>;
    dateLocale: Readonly<Ref<string>>;
    /** « jeudi 24 décembre » */
    dayLabel: (ymd: string) => string;
}) {
    const { t } = useI18n();
    const $q = useQuasar();
    const router = useRouter();
    const { confirm } = useConfirmDialog();
    const { announce } = useChangeAnnouncement();

    function programDay(date: string): ProgramDay {
        return { programId: programId.value, timezone: timezone.value, date };
    }

    async function applyTemplateDay(templateDay: TemplateDayOption, date: string): Promise<void> {
        const day = programDay(date);
        let result: AppliedTemplateDay;
        try {
            result = await createTripsOfTemplateDay(templateDay.id, day);
        } catch {
            $q.notify({ type: "negative", message: t("tripsCalendar.applyTemplateDayErrorGeneric") });
            return;
        }

        const { createdCount, actionIds } = result;
        const skippedCount = result.withoutProduct.length + result.notSaved.length;
        if (createdCount > 0) {
            announce({ value: createdCount, actionIds }, {
                kind: "saved",
                done: (created, refused) =>
                    t("tripsCalendar.applyTemplateDaySuccess", { created: created - refused }),
            });
        }
        if (skippedCount > 0) {
            notifySkippedSlots(templateDay, day, result);
        } else if (createdCount === 0) {
            $q.notify({ type: "info", message: t("tripsCalendar.applyTemplateDayEmptySlots") });
        }
    }

    /** « 9 h 00, 15 h 30 » */
    function slotTimes(slots: TemplateDaySlotOutput[]): string {
        return slots
            .map((slot) => slotTimeHm(slot.departure_time))
            .sort()
            .map((time) => formatSlotTime(time, dateLocale.value))
            .join(", ");
    }

    /** Stays until closed: staff correct the slots from it. */
    function notifySkippedSlots(
        templateDay: TemplateDayOption,
        day: ProgramDay,
        { createdCount, withoutProduct, notSaved }: AppliedTemplateDay,
    ): void {
        $q.notify({
            type: "warning",
            timeout: 0,
            group: false,
            multiLine: true,
            message: t("tripsCalendar.applyTemplateDaySkipped", {
                date: dayLabel(day.date),
                skipped: withoutProduct.length + notSaved.length,
            }),
            caption: [
                ...(withoutProduct.length > 0
                    ? [
                          t("tripsCalendar.applyTemplateDayNoProduct", {
                              times: slotTimes(withoutProduct),
                              name: templateDay.name,
                          }),
                      ]
                    : []),
                ...(notSaved.length > 0
                    ? [t("tripsCalendar.applyTemplateDayNotSaved", { times: slotTimes(notSaved) })]
                    : []),
                createdCount > 0
                    ? t("tripsCalendar.applyTemplateDayThenAddByHand")
                    : t("tripsCalendar.applyTemplateDayThenApplyAgain"),
            ].join("\n"),
            classes: "whitespace-pre-line",
            actions: [
                ...(withoutProduct.length > 0
                    ? [
                          {
                              label: t("tripsCalendar.openTemplateDay"),
                              color: "dark",
                              noCaps: true,
                              class: "min-h-11!",
                              handler: () => {
                                  void router.push({
                                      name: "template-days.edit",
                                      params: { programId: day.programId, templateDayId: templateDay.id },
                                  });
                              },
                          },
                      ]
                    : []),
                { label: t("common.close"), color: "dark", noCaps: true, class: "min-h-11!" },
            ],
        });
    }

    /** @param clearable What the page showed: the dialog counts these trips, and nothing else is deleted. */
    function confirmClearDay(date: string, clearable: ClearableTrips | null): void {
        if (clearable === null || clearable.ids.length === 0) {
            return;
        }
        const { ids, withVoyageCount, bookedCount } = clearable;
        const count = ids.length;
        const day = programDay(date);

        confirm({
            title: t("tripsCalendar.clearTripsConfirmTitle", { count, date: dayLabel(date) }, count),
            message: [
                ...(bookedCount > 0
                    ? [t("tripsCalendar.clearTripsKeepsBooked", { count: bookedCount }, bookedCount)]
                    : []),
                ...(withVoyageCount > 0
                    ? [t("tripsCalendar.clearTripsKeepsVoyages", { count: withVoyageCount }, withVoyageCount)]
                    : []),
                t("tripsCalendar.clearTripsNoEmail"),
            ],
            okLabel: t("tripsCalendar.clearTripsConfirm", { count }, count),
            cancelLabel: t("tripsCalendar.clearTripsCancel"),
            isDestructive: true,
            onOk: () => clearTrips(ids, day),
        });
    }

    async function clearTrips(tripIds: string[], day: ProgramDay): Promise<void> {
        let result: Awaited<ReturnType<typeof clearDay>>;
        try {
            result = await clearDay(tripIds, day);
        } catch {
            $q.notify({ type: "negative", message: t("tripsCalendar.clearTripsError") });
            return;
        }

        const { deletedCount, failedCount, actionIds } = result;
        if (deletedCount > 0) {
            announce({ value: deletedCount, actionIds }, {
                kind: "deleted",
                done: (deleted, refused) =>
                    t("tripsCalendar.clearTripsSuccess", { count: deleted - refused }, deleted - refused),
            });
        }
        if (failedCount > 0) {
            $q.notify({
                type: "warning",
                message: t("tripsCalendar.clearTripsSomeFailed", { count: failedCount }, failedCount),
            });
        } else if (deletedCount === 0) {
            $q.notify({ type: "info", message: t("tripsCalendar.clearTripsNothingToDo") });
        }
    }

    return { applyTemplateDay, confirmClearDay };
}
