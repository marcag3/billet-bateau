<template>
    <AppEntityEditPageLayout :title="t('templateDaysList.editPageTitle')" :back-to="backTo"
        :back-label="t('templateDaysList.backToList')">
        <q-banner v-if="showNotFound" class="bg-warning text-dark mb-4" rounded>
            {{ t("templateDaysList.notFound") }}
            <template #action>
                <q-btn color="primary" flat :label="t('templateDaysList.backToList')" :to="backTo" />
            </template>
        </q-banner>

        <template v-if="currentTemplateDay">
            <AppCardSection :label="t('templateDaysList.detailsSection')">
                <AppForm :has-changes="hasNameChanges" @submit="saveName">
                    <div class="column gap-4">
                        <q-input v-model="editName" v-bind="editNameProps" outlined :label="t('templateDaysList.name')"
                            :disable="isSavingName" />
                        <AppSubmitButton :label="t('templateDaysList.saveChanges')" class="self-start" />
                    </div>
                </AppForm>
            </AppCardSection>

            <AppCardSection :label="t('templateDaysList.slotCalendarSection')">
                <div class="text-caption text-grey-9 mb-2">
                    {{ t("templateDaysList.slotCalendarHint") }}
                </div>
                <AppDayCalendar v-model="slotCalendarDateStr" class="h-[32rem]"
                    :label="t('templateDaysList.slotCalendarSection')" :period-key="templateDayId"
                    :opening-time="slotCalendarOpeningTime" view="day" no-header
                    @click-time="openAddSlotDialog({ departureTime: $event.time })">
                    <template #day-body="{ scope }">
                        <div v-for="ev in slotCalendarEventsForScope(scope)" :key="ev.id"
                            class="pointer-events-auto overflow-hidden flex flex-col"
                            :style="slotEventPositionStyle(scope, ev)">
                            <q-btn dense no-caps align="left" padding="0 xs" outline :color="ev.isProductMissing ? 'deep-orange-10' : 'primary'"
                                class="@container flex-1 min-h-0 w-full items-start *:min-w-0" :style="slotText(scope, ev).style"
                                :aria-label="isShortened(scope, ev) ? `${ev.timeLabel} · ${ev.rest}` : undefined"
                                @click.stop="openEditSlotDialogByEventId(ev.id)">
                                <AppCalendarEventText :time="ev.timeLabel" :rest="isShortened(scope, ev) ? ev.details : ev.rest"
                                    :lines="slotText(scope, ev).lines" :keeps-icon="ev.isProductMissing">
                                    <template #after-time>
                                        <!-- It gives way to the warning, which asks staff to act. -->
                                        <span v-if="isShortened(scope, ev)" class="inline-block whitespace-nowrap"
                                            :class="{ '@max-[12.5em]:hidden!': ev.isProductMissing }">&nbsp;– {{ ev.shortEnd }}</span>
                                        <q-icon v-if="ev.isProductMissing" name="warning" size="min(1.2em, 1lh)" class="-my-1 ml-px align-middle" />
                                    </template>
                                </AppCalendarEventText>
                            </q-btn>
                        </div>
                    </template>
                </AppDayCalendar>
            </AppCardSection>
        </template>
    </AppEntityEditPageLayout>

    <AppFormDialog :model-value="slotDialogOpen" aria-labelledby="template-day-slot-title"
        @update:model-value="closeSlotDialog" @show="onSlotDialogShow">
        <q-card class="full-width" style="max-width: 600px">
            <q-card-section class="pb-0!">
                <h2 id="template-day-slot-title" class="text-h6 m-0">
                    {{
                        editingSlotId
                            ? t('templateDaysList.editSlotTitle')
                            : t('templateDaysList.addSlotTitle')
                    }}
                </h2>
            </q-card-section>

            <q-card-section>
                <AppTemplateDaySlotForm ref="templateDaySlotFormRef" v-model="slotForm" :has-changes="hasSlotChanges" :program-id="programId"
                    :saved-ticket-setup="savedTicketSetup"
                    :saved-internal-notes="editedSlot?.internal_notes ?? ''"
                    :editing-slot-id="editingSlotId" :former-details="formerSlotDetails"
                    :is-saving-slot="isSavingSlot" :is-deleting-slot="isDeletingSlot" @submit="submitSlotDialog"
                    @delete-request="confirmDeleteSlotFromDialog" />
            </q-card-section>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useQuasar } from "quasar";
import { useRoute } from "vue-router";
import { useLiveQuery } from "../composables/useLiveQuery";
import { eq } from "@tanstack/db";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { LocalDataNotReadyError, writeLocally } from "../powersync/local-writes";
import { liveQueryRows, rowsSoFar } from "../powersync/live-query-casts";
import type { ProductOutput } from "../powersync/products.collection";
import type { TemplateDaySlotOutput } from "../powersync/template-day-slots.collection";
import {
    comparableTicketSetup,
    createEmptySlotForm,
    parseTicketSetup,
    serializeTicketSetup,
    type SlotFormState,
} from "../models/template-day-slots/template-day-slot-form";
import {
    createTemplateDaySlotRow,
    deleteTemplateDaySlotRow,
    patchTemplateDaySlotRow,
} from "../models/template-day-slots/template-day-slots.model";
import {
    createTemplateDayFormSchema,
    type TemplateDayFormValues,
} from "../models/template-days/template-days.validation";
import { createQuasarFieldBinder } from "../validation/quasar-vee-fields";
import { normalizeTime } from "../utilities/datetime-input";
import { formatIsoInTimezone } from "../utilities/program-timezone-datetime";
import { formatSlotTime, slotProduct, slotTimeHm } from "../utilities/template-day-slot";
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useFormBaseline } from "../composables/useFormBaseline";
import { useChangeAnnouncement } from "../composables/useChangeAnnouncement";
import { useProgramProductDetails } from "../composables/useProgramProductDetails";
import { useSavedValues } from "../composables/useSavedValues";
import AppEntityEditPageLayout from "../layouts/AppEntityEditPageLayout.vue";
import AppDayCalendar from "../components/molecules/AppDayCalendar.vue";
import AppFormDialog from "../components/molecules/AppFormDialog.vue";
import AppCalendarEventText from "../components/ui/AppCalendarEventText.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppForm from "../components/ui/AppForm.vue";
import AppSubmitButton from "../components/ui/AppSubmitButton.vue";
import AppTemplateDaySlotForm from "../components/molecules/AppTemplateDaySlotForm.vue";
import { isValidTimeHm } from "../utilities/trip-departure-query";
import {
    assignOverlappingIntervalColumnLayout,
    calendarOpeningTime,
    computeDayCalendarEventPositionStyle,
    DAY_EVENT_TEXT,
    fitEventText,
    laterDayEnd,
    normalizeCalendarEventDurationMinutes,
    scaledTextSize,
    shortLaterDayEnd,
    type DayCalendarLayoutColumns,
} from "../utilities/day-calendar-event-layout";

const powersync = getAppPowerSyncContext();

const { t, locale } = useI18n();
const $q = useQuasar();
const route = useRoute();
const { confirm } = useConfirmDialog();
const { saveAndAnnounce } = useChangeAnnouncement();

// --- Collections ---

const templateDaysCollection = powersync.collections.template_days;
const templateDaySlotsCollection = powersync.collections.template_day_slots;

// --- Route params ---

const programId = computed(() => String(route.params.programId ?? "").trim());
const templateDayId = computed(() =>
    String(route.params.templateDayId ?? "").trim(),
);

const backTo = computed(() => ({
    name: "template-days.list" as const,
    params: { programId: programId.value },
}));

// --- Template day query ---

const { data: templateDays } = useLiveQuery(
    (queryBuilder) => {
        const col = templateDaysCollection.value;
        const pid = powersync.activeProgramIdRef.value.trim();
        if (!col || pid.length === 0) return undefined;
        return queryBuilder
            .from({ td: col })
            .where(({ td }) => eq(td.program_id, pid));
    },
    [templateDaysCollection, powersync.activeProgramIdRef],
);

const currentTemplateDay = computed(() => {
    const id = templateDayId.value;
    if (id.length === 0) return null;
    return templateDays.value?.find((td) => String(td.id) === id) ?? null;
});

const showNotFound = computed(
    () =>
        templateDays.value !== null &&
        templateDayId.value.length > 0 &&
        currentTemplateDay.value == null,
);

// --- Name edit ---

const nameForm = useForm<TemplateDayFormValues>({
    validationSchema: computed(() => createTemplateDayFormSchema(t)),
    initialValues: { name: "" },
});
const { isSubmitting: isSavingName } = nameForm;
const [editName, editNameProps] = createQuasarFieldBinder(nameForm.defineField)("name");

const { hasChanges: hasNameChanges } = useSavedValues(nameForm, () => {
    const td = currentTemplateDay.value;
    return td === null ? null : { id: String(td.id), values: { name: String(td.name ?? "") } };
});

const saveName = nameForm.handleSubmit(async ({ name }) => {
    const td = currentTemplateDay.value;
    if (!td) return;
    await saveAndAnnounce(
        () =>
            writeLocally("template_days", (templateDays) =>
                templateDays.update(String(td.id), (draft) => {
                    draft.name = name;
                }),
            ),
        {
            kind: "saved",
            done: t("templateDaysList.changesSaved"),
            errorGeneric: t("templateDaysList.errorGeneric"),
        },
    );
});

// --- Products ---

const { products, waterRoute, shapeDetails } = useProgramProductDetails(programId);

// --- Slots query ---

const { data: slots } = useLiveQuery(
    (queryBuilder) => {
        const col = templateDaySlotsCollection.value;
        const tdid = templateDayId.value;
        if (!col || tdid.length === 0) return undefined;
        return queryBuilder
            .from({ s: col })
            .where(({ s }) => eq(s.template_day_id, tdid));
    },
    [templateDaySlotsCollection, templateDayId],
);

const sortedSlots = computed((): TemplateDaySlotOutput[] | null => {
    const list = liveQueryRows<TemplateDaySlotOutput>(slots.value);
    return list && [...list].sort((a, b) => {
        const aOrder = a.sort_order ?? 0;
        const bOrder = b.sort_order ?? 0;
        if (aOrder !== bOrder) return aOrder - bOrder;
        const aTime = a.departure_time ?? "";
        const bTime = b.departure_time ?? "";
        return aTime.localeCompare(bTime);
    });
});

// --- Slot day calendar (any day does: the date is not shown, and only departure times are stored) ---

const slotCalendarDateStr = ref("2000-01-01");

const slotCalendarDateLocale = computed(() =>
    locale.value === "fr" ? "fr-CA" : "en-CA",
);

/** QCalendar `#day-body` slot scope helpers (see `getScopeForSlot` in QCalendar). */
interface DayBodyScope {
    timestamp: { date: string };
    timeStartPos: (time: string, clamp?: boolean) => number | false;
    timeDurationHeight: (minutes: number) => number;
}

interface SlotCalendarEvent extends DayCalendarLayoutColumns {
    id: string;
    /** The time in the language of the page. */
    timeLabel: string;
    /** When it ends if it is on a later day, then its details. */
    rest: string;
    /** Its product, and what it offers. */
    details: string;
    /** For a block of a single line. Null for a slot that ends on its day. */
    shortEnd: string | null;
    /** Applying the template day skips it. */
    isProductMissing: boolean;
    /** Calendar date `YYYY-MM-DD` (display only). */
    date: string;
    /** `HH:mm` (24h) for QCalendar interval positioning. */
    time: string;
    /** Bar height in minutes (from water route duration). */
    durationMinutes: number;
}

/** Null until the slots and their products are loaded: every slot would look like its product is gone. */
const slotCalendarEvents = computed((): SlotCalendarEvent[] | null => {
    if (sortedSlots.value === null || products.value === null) {
        return null;
    }
    const base: Array<
        Omit<SlotCalendarEvent, keyof DayCalendarLayoutColumns>
    > = [];
    for (const slot of sortedSlots.value) {
        const time = slotTimeHm(slot.departure_time);
        if (!isValidTimeHm(time)) {
            continue;
        }
        const product = slotProduct(slot, products.value);
        base.push({
            id: String(slot.id),
            date: slotCalendarDateStr.value,
            time,
            ...slotCalendarTexts(slot, product),
            isProductMissing: product === undefined,
            durationMinutes: normalizeCalendarEventDurationMinutes(waterRoute(product ?? slot)?.duration_minutes),
        });
    }
    return assignOverlappingIntervalColumnLayout(base);
});

const slotCalendarOpeningTime = computed((): string | null =>
    slotCalendarEvents.value && calendarOpeningTime(slotCalendarEvents.value.map((ev) => ev.time)),
);

function slotCalendarEventsForScope(scope: DayBodyScope): SlotCalendarEvent[] {
    if (scope.timestamp.date !== slotCalendarDateStr.value) {
        return [];
    }
    return rowsSoFar(slotCalendarEvents.value);
}

/** Its block stops at midnight. Null for a slot that ends on its day. */
function slotLaterDayEnd(
    slot: TemplateDaySlotOutput,
    product: ProductOutput | undefined,
): { time: string; daysLater: number } | null {
    const end = laterDayEnd(
        Date.parse(`${slotCalendarDateStr.value}T${slotTimeHm(slot.departure_time)}:00Z`),
        normalizeCalendarEventDurationMinutes(waterRoute(product ?? slot)?.duration_minutes, 0),
        "UTC",
    );

    return end && {
        time: formatIsoInTimezone(end.iso, "UTC", slotCalendarDateLocale.value, { timeStyle: "short" }),
        daysLater: end.daysLater,
    };
}

/** Without its product, a slot shows what it had when it was saved. */
function slotCalendarTexts(
    slot: TemplateDaySlotOutput,
    product: ProductOutput | undefined,
): Pick<SlotCalendarEvent, "timeLabel" | "rest" | "details" | "shortEnd"> {
    const name = product === undefined
        ? t("templateDaysList.productMissing")
        : String(product.name ?? "").trim();

    const end = slotLaterDayEnd(slot, product);
    const details = [name, shapeDetails(product ?? slot)].filter((part) => part !== "").join(" · ");

    return {
        timeLabel: formatSlotTime(slot.departure_time, slotCalendarDateLocale.value),
        rest: end === null
            ? details
            : `${t("templateDaysList.untilLaterDay", { time: end.time, count: end.daysLater }, end.daysLater)} · ${details}`,
        details,
        shortEnd: end && shortLaterDayEnd(end),
    };
}

function slotEventPositionStyle(
    scope: DayBodyScope,
    ev: SlotCalendarEvent,
): Record<string, string> {
    return computeDayCalendarEventPositionStyle(scope, {
        time: ev.time,
        columnIndex: ev.columnIndex,
        columnCount: ev.columnCount,
        durationMinutes: ev.durationMinutes,
    });
}

function slotText(scope: DayBodyScope, ev: SlotCalendarEvent) {
    return fitEventText(parseFloat(slotEventPositionStyle(scope, ev).height), scaledTextSize(DAY_EVENT_TEXT));
}

/** A sentence would push the end out of a block of a single line. */
function isShortened(scope: DayBodyScope, ev: SlotCalendarEvent): boolean {
    return ev.shortEnd !== null && slotText(scope, ev).lines === 1;
}

function openEditSlotDialogByEventId(id: string): void {
    if (id.length === 0) {
        return;
    }
    const slot = sortedSlots.value?.find((s) => String(s.id) === id);
    if (slot) {
        openEditSlotDialog(slot);
    }
}

// --- Slot dialog ---

const slotDialogOpen = ref(false);
const editingSlotId = ref<string | null>(null);
const slotForm = ref<SlotFormState>(createEmptySlotForm());
const { hasChanges: hasSlotChanges, markUnchanged: markSlotUnchanged } = useFormBaseline(() => {
    const { departureTime, productId, internalNotes } = slotForm.value;
    return [departureTime, productId, comparableTicketSetup(slotForm.value), internalNotes];
});
const editedSlot = computed(() => sortedSlots.value?.find(({ id }) => id === editingSlotId.value));
const formerSlotDetails = computed(() => (editedSlot.value === undefined ? "" : shapeDetails(editedSlot.value)));
const savedTicketSetup = computed(() =>
    editedSlot.value === undefined ? null : parseTicketSetup(editedSlot.value.ticket_setup),
);
const isSavingSlot = ref(false);
const isDeletingSlot = ref(false);
const templateDaySlotFormRef = ref<{
    prepareAddModeFocus: () => void;
} | null>(null);

function onSlotDialogShow(): void {
    if (editingSlotId.value != null) {
        return;
    }
    templateDaySlotFormRef.value?.prepareAddModeFocus();
}

function openAddSlotDialog(prefill?: { departureTime?: string }): void {
    editingSlotId.value = null;
    const form = createEmptySlotForm();
    const raw = prefill?.departureTime?.trim() ?? "";
    if (raw.length > 0) {
        const hm = raw.length >= 5 ? raw.slice(0, 5) : raw;
        if (isValidTimeHm(hm)) {
            form.departureTime = hm;
        }
    }
    slotForm.value = form;
    markSlotUnchanged();
    slotDialogOpen.value = true;
}

function openEditSlotDialog(slot: TemplateDaySlotOutput) {
    editingSlotId.value = String(slot.id);
    const ticketState = parseTicketSetup(slot.ticket_setup);
    slotForm.value = {
        departureTime: slotTimeHm(slot.departure_time),
        // A slot opens from the calendar, which waits for the products.
        productId: slotProduct(slot, rowsSoFar(products.value))?.id ?? null,
        ticketPolicy: ticketState.ticketPolicy,
        allowedTicketTypeIds: ticketState.allowedTicketTypeIds,
        minPerBooking: ticketState.minPerBooking,
        maxPerBooking: ticketState.maxPerBooking,
        constraintNotes: ticketState.constraintNotes,
        internalNotes: slot.internal_notes ?? "",
    };
    markSlotUnchanged();
    slotDialogOpen.value = true;
}

function closeSlotDialog() {
    slotDialogOpen.value = false;
    editingSlotId.value = null;
    slotForm.value = createEmptySlotForm();
}

function formatDepartureTimeForConfirm(raw: string): string {
    const v = raw.trim();
    if (v.length >= 5 && v[2] === ":") {
        return v.substring(0, 5);
    }
    return v.length > 0 ? v : "—";
}

function confirmDeleteSlotFromDialog(): void {
    if (isDeletingSlot.value) {
        return;
    }
    const id = editingSlotId.value;
    if (id == null || id.length === 0) {
        return;
    }
    const time = formatDepartureTimeForConfirm(slotForm.value.departureTime);
    confirm({
        title: t("templateDaysList.deleteSlotConfirmTitle"),
        message: t("templateDaysList.deleteSlotConfirmMessage", { time }),
        okLabel: t("common.delete"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            isDeletingSlot.value = true;
            await saveAndAnnounce(
                async () => {
                    const saved = await deleteTemplateDaySlotRow(id);
                    closeSlotDialog();
                    return saved;
                },
                {
                    kind: "deleted",
                    done: t("templateDaysList.slotDeleted"),
                    errorGeneric: t("templateDaysList.errorGeneric"),
                },
            );
            isDeletingSlot.value = false;
        },
    });
}

function getNextSortOrder(): number {
    const list = sortedSlots.value;
    if (list === null) {
        throw new LocalDataNotReadyError();
    }
    if (list.length === 0) return 0;
    return (list[list.length - 1]?.sort_order ?? 0) + 1;
}

function cloneSlotFormForAddAnother(form: SlotFormState): SlotFormState {
    return {
        departureTime: "",
        productId: form.productId,
        ticketPolicy: form.ticketPolicy,
        allowedTicketTypeIds: [...form.allowedTicketTypeIds],
        minPerBooking: form.minPerBooking,
        maxPerBooking: form.maxPerBooking,
        constraintNotes: form.constraintNotes,
        internalNotes: form.internalNotes,
    };
}

async function submitSlotDialog(closeAfter: boolean): Promise<void> {
    const form = slotForm.value;

    const product = slotProduct({ product_id: form.productId }, rowsSoFar(products.value));
    // The form refuses the rest. It has no field for the product when the program has none.
    if (product === undefined) {
        $q.notify({
            type: "negative",
            message: t("templateDaysList.productRequired"),
        });
        return;
    }

    const ticketSetupJson = serializeTicketSetup(form);
    const normalizedTime = normalizeTime(form.departureTime);
    const isEdit = editingSlotId.value != null;

    isSavingSlot.value = true;
    await saveAndAnnounce(
        async () => {
            if (isEdit && editingSlotId.value) {
                const saved = await patchTemplateDaySlotRow(editingSlotId.value, {
                    departureTime: normalizedTime,
                    product,
                    ticketSetup: ticketSetupJson,
                    internalNotes:
                        form.internalNotes.length > 0
                            ? form.internalNotes
                            : null,
                });
                closeSlotDialog();
                return saved;
            } else {
                const saved = await createTemplateDaySlotRow({
                    templateDayId: templateDayId.value,
                    sortOrder: getNextSortOrder(),
                    departureTime: normalizedTime,
                    product,
                    ticketSetup: ticketSetupJson,
                    internalNotes:
                        form.internalNotes.length > 0
                            ? form.internalNotes
                            : null,
                });
                if (closeAfter) {
                    closeSlotDialog();
                } else {
                    slotForm.value = cloneSlotFormForAddAnother(form);
                    markSlotUnchanged();
                    templateDaySlotFormRef.value?.prepareAddModeFocus();
                }
                return saved;
            }
        },
        {
            kind: "saved",
            done: isEdit
                ? t("templateDaysList.slotUpdated")
                : t("templateDaysList.slotCreated"),
            errorGeneric: t("templateDaysList.errorGeneric"),
        },
    );
    isSavingSlot.value = false;
}
</script>