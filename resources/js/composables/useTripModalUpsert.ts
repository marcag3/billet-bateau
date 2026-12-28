import { computed, ref, toValue, type MaybeRefOrGetter } from "vue";
import { useI18n } from "vue-i18n";
import { onBeforeRouteUpdate, useRoute, useRouter, type LocationQuery } from "vue-router";
import { ulid } from "ulid";
import { parseTicketSetup, serializeTicketSetup } from "../models/template-day-slots/template-day-slot-form";
import type { TripUpsertFormValues } from "../models/trips/trips.validation";
import { controlContextNamedRoute } from "../utilities/control-context-route";
import { parseTripCreateDepartureQuery } from "../utilities/trip-departure-query";
import {
    formatIsoInTimezone,
    isoToProgramDateAndTime,
    programWallClockToIso,
    toIsoOrNull,
} from "../utilities/program-timezone-datetime";
import { UserFacingError } from "../utilities/user-facing-error";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { rowsSoFar } from "../powersync/live-query-casts";
import { deleteUnused } from "../powersync/deletions";
import { writeLocally } from "../powersync/local-writes";
import { useCancellationDialogs } from "./useCancellationDialogs";
import { useConfirmDialog } from "./useConfirmDialog";
import { useChangeAnnouncement } from "./useChangeAnnouncement";
import { useDeletionBlocks } from "./useDeletionBlocks";
import { useProgramTimezone } from "./useProgramTimezone";
import type { ProgramTrip } from "./useProgramTrips";

export const TRIP_MODAL_QUERY_KEY = "tripModal" as const;
export const TRIP_MODAL_TRIP_ID_QUERY_KEY = "tripId" as const;

export type TripModalBaseRouteName = "trips";

function stripTripModalKeys(query: LocationQuery): LocationQuery {
    const next: LocationQuery = { ...query };
    delete next[TRIP_MODAL_QUERY_KEY];
    delete next[TRIP_MODAL_TRIP_ID_QUERY_KEY];
    delete next.departureDate;
    delete next.departureTime;
    return next;
}

/**
 * Route-driven trip create/edit modal: reads `tripModal=create|edit` and optional
 * `tripId`, `departureDate`, `departureTime` from the current route query.
 *
 * @param trips All the trips of the program, those outside of its dates too. Null until they are loaded: a trip is not missing before.
 * @param confirmDiscard Asks before the changes of the form are lost.
 */
export function useTripModalUpsert(
    baseRouteName: TripModalBaseRouteName,
    trips: MaybeRefOrGetter<readonly ProgramTrip[] | null>,
    confirmDiscard: () => boolean | Promise<boolean>,
) {
    const route = useRoute();
    const router = useRouter();
    const { t, locale } = useI18n();
    const powersync = getAppPowerSyncContext();
    const { saveAndAnnounce } = useChangeAnnouncement();
    const { deletionBlockOf } = useDeletionBlocks("trips");
    const { confirm } = useConfirmDialog();
    const { confirmReschedule } = useCancellationDialogs();

    const isDeleting = ref(false);

    const programId = computed(() =>
        String(route.params.programId ?? "").trim(),
    );

    const programTimezone = useProgramTimezone(programId);

    const modalMode = computed<"create" | "edit" | null>(() => {
        const raw = String(route.query[TRIP_MODAL_QUERY_KEY] ?? "")
            .trim()
            .toLowerCase();
        if (raw === "create" || raw === "edit") {
            return raw;
        }
        return null;
    });

    const editTripId = computed(() => {
        const id = String(
            route.query[TRIP_MODAL_TRIP_ID_QUERY_KEY] ?? "",
        ).trim();
        return id.length > 0 ? id : "";
    });

    const dialogModel = computed({
        get: (): boolean => modalMode.value != null,
        set: (open: boolean): void => {
            if (!open) {
                void closeModal();
            }
        },
    });

    let isClosing = false;

    /** Without asking: the form is saved, deleted or given up. */
    async function closeModal(): Promise<void> {
        if (modalMode.value == null) {
            return;
        }
        isClosing = true;
        try {
            await router.replace({
                name: baseRouteName,
                params: { programId: programId.value },
                query: stripTripModalKeys(route.query),
            });
        } finally {
            isClosing = false;
        }
    }

    /** The Back button and the switch to another trip only change the query. The dialog asks for another program. */
    onBeforeRouteUpdate((to, from) => {
        const isOtherPage = to.params.programId !== from.params.programId;
        const isSameForm = [TRIP_MODAL_QUERY_KEY, TRIP_MODAL_TRIP_ID_QUERY_KEY].every(
            (key) => to.query[key] === from.query[key],
        );

        return isClosing || isOtherPage || isSameForm || confirmDiscard();
    });

    function openCreateModal(
        extra?: Partial<{ departureDate: string; departureTime: string }>,
    ): void {
        void router.push({
            name: baseRouteName,
            params: { programId: programId.value },
            query: {
                ...stripTripModalKeys(route.query),
                [TRIP_MODAL_QUERY_KEY]: "create",
                ...(extra?.departureDate != null && extra.departureDate !== ""
                    ? { departureDate: extra.departureDate }
                    : {}),
                ...(extra?.departureTime != null && extra.departureTime !== ""
                    ? { departureTime: extra.departureTime }
                    : {}),
            },
        });
    }

    function openEditModal(tripId: string): void {
        if (tripId.length === 0) {
            return;
        }
        void router.push({
            name: baseRouteName,
            params: { programId: programId.value },
            query: {
                ...stripTripModalKeys(route.query),
                [TRIP_MODAL_QUERY_KEY]: "edit",
                [TRIP_MODAL_TRIP_ID_QUERY_KEY]: tripId,
            },
        });
    }

    function replaceEditTripId(nextId: string): void {
        if (nextId.length === 0) {
            return;
        }
        void router.replace({
            name: baseRouteName,
            params: { programId: programId.value },
            query: {
                ...route.query,
                [TRIP_MODAL_QUERY_KEY]: "edit",
                [TRIP_MODAL_TRIP_ID_QUERY_KEY]: nextId,
            },
        });
    }

    /** In the order in which they were created. They only show with the trip of the dialog. */
    const tripsById = computed(() => [...rowsSoFar(toValue(trips))].sort((a, b) => (a.id < b.id ? -1 : 1)));

    const currentTrip = computed((): ProgramTrip | null => {
        const id = editTripId.value;
        if (id.length === 0) {
            return null;
        }
        return tripsById.value.find((row) => row.id === id) ?? null;
    });

    /** The current departure of the trip, or `null` when it has none. */
    const currentVoyage = computed(() => currentTrip.value?.voyage ?? null);

    /** Its page, whose way back is the list of the day of the trip. */
    const voyageRoute = computed(() =>
        currentVoyage.value === null
            ? null
            : controlContextNamedRoute(
                  {
                      params: route.params,
                      query: { date: tripFormSeed.value?.scheduledDepartureDate ?? null },
                  },
                  "control.voyages.edit",
                  { voyageId: currentVoyage.value.id },
              ),
    );

    const neighbors = computed(() => {
        const id = editTripId.value;
        const list = tripsById.value;
        const ids = list.map((t) => String(t.id));
        const idx = id.length === 0 ? -1 : ids.indexOf(id);
        if (idx < 0) {
            return { prev: null, next: null, index: -1, total: ids.length };
        }
        return {
            prev: idx > 0 ? String(ids[idx - 1]) : null,
            next: idx < ids.length - 1 ? String(ids[idx + 1]) : null,
            index: idx,
            total: ids.length,
        };
    });

    const showNotFound = computed(
        () =>
            modalMode.value === "edit" &&
            toValue(trips) !== null &&
            editTripId.value.length > 0 &&
            currentTrip.value == null,
    );

    const tripCreateSeed = computed((): Partial<TripUpsertFormValues> | null => {
        if (modalMode.value !== "create") {
            return null;
        }
        const parsed = parseTripCreateDepartureQuery(route.query);
        if (parsed == null) {
            return null;
        }
        return {
            scheduledDepartureDate: parsed.scheduledDepartureDate,
            scheduledDepartureTime: parsed.scheduledDepartureTime,
            productId: "",
        };
    });

    const tripFormSeed = computed((): Partial<TripUpsertFormValues> | null => {
        const tr = currentTrip.value;
        if (!tr) {
            return null;
        }
        const { date, time } = isoToProgramDateAndTime(
            String(tr.scheduled_departure_at ?? ""),
            programTimezone.value,
        );
        return {
            scheduledDepartureDate: date,
            scheduledDepartureTime: time,
            productId:
                tr.product_id == null || String(tr.product_id).length === 0
                    ? ""
                    : String(tr.product_id),
            ticketSetup: parseTicketSetup(tr.ticket_setup),
        };
    });

    function formatSwitcherLabel(tr: ProgramTrip) {
        const raw = tr.scheduled_departure_at;
        if (raw == null || String(raw) === "") {
            return String(tr.id ?? "");
        }
        const d = new Date(String(raw));
        if (Number.isNaN(d.getTime())) {
            return String(raw);
        }
        return formatIsoInTimezone(String(raw), programTimezone.value, String(locale.value), {
            dateStyle: "medium",
            timeStyle: "short",
        });
    }

    const tripSwitcherOptions = computed(() =>
        tripsById.value.map((tr) => ({
            label: formatSwitcherLabel(tr),
            value: String(tr.id),
        })),
    );

    function onSwitchTrip(nextId: string | null | undefined): void {
        if (nextId == null || String(nextId) === String(editTripId.value)) {
            return;
        }
        replaceEditTripId(String(nextId));
    }

    function goPrev(): void {
        const p = neighbors.value.prev;
        if (p) {
            onSwitchTrip(p);
        }
    }

    function goNext(): void {
        const n = neighbors.value.next;
        if (n) {
            onSwitchTrip(n);
        }
    }

    async function submitCreateTrip(
        values: TripUpsertFormValues,
    ): Promise<void> {
        await saveAndAnnounce(
            async () => {
                const pid = powersync.activeProgramIdRef.value.trim();
                if (pid.length === 0) {
                    throw new UserFacingError(t("common.selectProgramFirst"));
                }
                const tripId = ulid();
                const iso = programWallClockToIso(
                    values.scheduledDepartureDate,
                    values.scheduledDepartureTime,
                    programTimezone.value,
                );

                const saved = await writeLocally("trips", (trips) =>
                    trips.insert({
                        id: tripId,
                        program_id: pid,
                        product_id: values.productId,
                        scheduled_departure_at: iso,
                        ticket_setup: serializeTicketSetup(values.ticketSetup),
                    }),
                );
                await closeModal();
                return saved;
            },
            {
                kind: "saved",
                done: t("tripsList.created"),
                errorGeneric: t("tripsList.errorGeneric"),
            },
        );
    }

    async function submitUpdateTrip(
        values: TripUpsertFormValues,
    ): Promise<void> {
        const id = editTripId.value;
        const tr = currentTrip.value;
        if (id.length === 0 || tr === null) {
            return;
        }
        const timezone = programTimezone.value;
        const saved = isoToProgramDateAndTime(String(tr.scheduled_departure_at ?? ""), timezone);
        // The fields have no seconds: writing a time that nobody changed could move the trip, and tell its guests.
        const newDepartureAt =
            saved.date === values.scheduledDepartureDate && saved.time === values.scheduledDepartureTime
                ? null
                : programWallClockToIso(values.scheduledDepartureDate, values.scheduledDepartureTime, timezone);
        const { isConfirmed, isEmailAnnounced } =
            newDepartureAt === null
                ? { isConfirmed: true, isEmailAnnounced: false }
                : await confirmReschedule({ trip: tr, departureAt: newDepartureAt, timezone });
        if (!isConfirmed) {
            return;
        }
        // Sent with the change: the server warns staff when it arrives too late for the emails.
        const metadata = isEmailAnnounced
            ? { announced_previous_departure_at: toIsoOrNull(tr.scheduled_departure_at) }
            : undefined;
        await saveAndAnnounce(
            async () => {
                const ticketSetup = serializeTicketSetup(values.ticketSetup);
                // The server writes the same JSON in another order: that is not a change to upload.
                const isTicketSetupChanged =
                    ticketSetup !== serializeTicketSetup(parseTicketSetup(tr.ticket_setup));
                return writeLocally("trips", (trips) =>
                    trips.update(id, { metadata }, (draft) => {
                        if (newDepartureAt !== null) {
                            draft.scheduled_departure_at = newDepartureAt;
                        }
                        draft.product_id = values.productId;
                        if (isTicketSetupChanged) {
                            draft.ticket_setup = ticketSetup;
                        }
                    }),
                );
            },
            {
                kind: "saved",
                done: t("tripsList.changesSaved"),
                errorGeneric: t("tripsList.errorGeneric"),
            },
        );
    }

    /** As `deletionBlockOf()`, for the trip of the form. */
    const deletionBlock = computed(() => deletionBlockOf(editTripId.value));

    function confirmDelete(): void {
        const tr = currentTrip.value;
        if (!tr) {
            return;
        }
        confirm({
            title: t("tripsList.deleteConfirmTitle"),
            message: t("tripsList.deleteConfirmMessage"),
            okLabel: t("common.delete"),
            cancelLabel: t("common.keep"),
            isDestructive: true,
            onOk: async () => {
                isDeleting.value = true;
                await saveAndAnnounce(
                    async () => {
                        const saved = await deleteUnused("trips", String(tr.id));
                        await closeModal();
                        return saved;
                    },
                    {
                        kind: "deleted",
                        done: t("tripsList.deleted"),
                        errorGeneric: t("tripsList.errorGeneric"),
                    },
                );
                isDeleting.value = false;
            },
        });
    }

    const modalTitle = computed(() => {
        if (modalMode.value === "create") {
            return t("tripsList.createModalTitle");
        }
        if (modalMode.value === "edit") {
            return t("tripsList.editModalTitle");
        }
        return "";
    });

    const modalDescription = computed(() => {
        if (modalMode.value === "create") {
            return t("tripsList.createModalDescription");
        }
        if (modalMode.value === "edit") {
            return t("tripsList.editModalDescription");
        }
        return "";
    });

    return {
        programId,
        modalMode,
        dialogModel,
        openCreateModal,
        openEditModal,
        editTripId,
        tripCreateSeed,
        tripFormSeed,
        currentTrip,
        currentVoyage,
        voyageRoute,
        neighbors,
        tripSwitcherOptions,
        onSwitchTrip,
        goPrev,
        goNext,
        showNotFound,
        isDeleting,
        deletionBlock,
        submitCreateTrip,
        submitUpdateTrip,
        confirmDelete,
        modalTitle,
        modalDescription,
    };
}
