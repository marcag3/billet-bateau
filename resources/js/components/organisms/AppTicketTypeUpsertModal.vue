<template>
    <AppFormDialog
        v-model="dialogModel"
        aria-labelledby="ticket-type-form-title"
        @hide="onDialogHide"
    >
        <q-card
            class="p-0"
            style="width: min(560px, 92vw); max-width: 100%"
        >
            <q-card-section class="row items-center pb-0!">
                <h2 id="ticket-type-form-title" class="text-h6 m-0">
                    {{
                        modalMode === "edit"
                            ? t("ticketTypesList.editTitle")
                            : t("ticketTypesList.createTitle")
                    }}
                </h2>
                <q-space />
                <q-btn
                    v-close-popup
                    flat
                    round
                    dense
                    icon="close"
                    :aria-label="t('ticketTypesList.cancel')"
                />
            </q-card-section>

            <q-card-section>
                <AppTicketTypeForm
                    :seed="formSeed"
                    :reference-ticket-type-options="referenceTicketTypeOptions"
                    :editing-ticket-type-id="editingId"
                    :submit-fn="onSubmitTicketType"
                >
                    <template #actions="{ isSubmitting: formSubmitting }">
                        <div class="row justify-end gap-2 mt-4">
                            <q-btn
                                v-close-popup
                                flat
                                :label="t('ticketTypesList.cancel')"
                                :disable="formSubmitting"
                            />
                            <AppSubmitButton
                                :label="
                                    modalMode === 'edit'
                                        ? t('ticketTypesList.save')
                                        : t('ticketTypesList.create')
                                "
                            />
                        </div>
                    </template>
                </AppTicketTypeForm>
            </q-card-section>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { ulid } from "ulid";
import AppFormDialog from "../molecules/AppFormDialog.vue";
import AppTicketTypeForm from "../molecules/AppTicketTypeForm.vue";
import AppSubmitButton from "../ui/AppSubmitButton.vue";
import type { TicketTypeFormValues } from "../../models/ticket-types/ticket-types.validation";
import type { TicketTypeOutput } from "../../powersync/ticket-types.collection";
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";
import { writeLocally } from "../../powersync/local-writes";
import { formatPriceInput, parsePriceInput } from "../../utilities/price-input";
import { applyChanges, type FormChanges } from "../../utilities/form-changes";
import { UserFacingError } from "../../utilities/user-facing-error";
import { useChangeAnnouncement } from "../../composables/useChangeAnnouncement";
import { useEditedRow } from "../../composables/useEditedRow";
import { useProgramTicketTypes } from "../../composables/useProgramTicketTypes";

const { t, locale } = useI18n();
const powersync = getAppPowerSyncContext();
const { saveAndAnnounce } = useChangeAnnouncement();

const { data: ticketTypes } = useProgramTicketTypes(powersync.activeProgramIdRef);
const { openedRow, editedRow } = useEditedRow<TicketTypeOutput>(() => ticketTypes.value);
const editingId = computed(() => String(editedRow.value?.id ?? ""));
const formSeed = computed(() => editedRow.value && rowToFormValues(editedRow.value));

const referenceTicketTypeOptions = computed(() => {
    const currentId = editingId.value;
    return ticketTypes.value && ticketTypes.value
        .filter((row) => row.id !== currentId)
        .map((row) => ({ value: row.id, label: row.title || "—" }));
});

const dialogModel = ref(false);
const modalMode = ref<"create" | "edit">("create");

/**
 * @param {TicketTypeOutput} row
 * @returns {TicketTypeFormValues}
 */
function rowToFormValues(row: TicketTypeOutput): TicketTypeFormValues {
    const max = row.max_per_purchase;

    return {
        title: String(row.title ?? ""),
        price: formatPriceInput(row.price_cents, locale.value),
        isPayWhatYouCan: row.is_pay_what_you_can === true,
        minPerPurchase: Number(row.min_per_purchase ?? 0),
        maxPerPurchase:
            max === null || max === undefined ? null : Number(max),
        dependsOnTicketTypeId:
            row.depends_on_ticket_type_id === null
            || row.depends_on_ticket_type_id === undefined
            || String(row.depends_on_ticket_type_id).trim() === ""
                ? null
                : String(row.depends_on_ticket_type_id),
        maxPerReferenceTicket:
            row.max_per_reference_ticket === null
            || row.max_per_reference_ticket === undefined
                ? null
                : Number(row.max_per_reference_ticket),
    };
}

/**
 * @returns {void}
 */
function closeModal(): void {
    dialogModel.value = false;
}

/**
 * @returns {void}
 */
function resetModalState(): void {
    modalMode.value = "create";
    openedRow.value = null;
}

/**
 * @returns {void}
 */
function onDialogHide(): void {
    resetModalState();
}

/**
 * @returns {void}
 */
function openCreateModal(): void {
    modalMode.value = "create";
    openedRow.value = null;
    dialogModel.value = true;
}

/**
 * @param {TicketTypeOutput} row
 * @returns {void}
 */
function openEditModal(row: TicketTypeOutput): void {
    modalMode.value = "edit";
    openedRow.value = row;
    dialogModel.value = true;
}

async function onSubmitTicketType(
    values: TicketTypeFormValues,
    changes: FormChanges<TicketTypeFormValues>,
): Promise<void> {
    const idSnapshot = editingId.value;
    const wasEditing = idSnapshot.length > 0;
    const priceCentsOf = (text: string) => parsePriceInput(text) ?? null;

    await saveAndAnnounce(
        async () => {
            let saved;
            if (wasEditing) {
                saved = await writeLocally("ticket_types", (ticketTypes) =>
                    ticketTypes.update(idSnapshot, (draft) =>
                        applyChanges(draft, changes, {
                            title: (title) => ({ title }),
                            price: (text) => ({ price_cents: priceCentsOf(text) }),
                            isPayWhatYouCan: (isFree) => ({ is_pay_what_you_can: isFree ? 1 : 0 }),
                            minPerPurchase: (min) => ({ min_per_purchase: min }),
                            maxPerPurchase: (max) => ({ max_per_purchase: max }),
                            dependsOnTicketTypeId: (id) => ({ depends_on_ticket_type_id: id }),
                            maxPerReferenceTicket: (max) => ({ max_per_reference_ticket: max }),
                        }),
                    ),
                );
            } else {
                const programId = powersync.activeProgramIdRef.value.trim();
                if (programId.length === 0) {
                    throw new UserFacingError(t("common.selectProgramFirst"));
                }
                const id = ulid();
                saved = await writeLocally("ticket_types", (ticketTypes) =>
                    ticketTypes.insert({
                        id,
                        program_id: programId,
                        title: values.title,
                        price_cents: priceCentsOf(values.price),
                        is_pay_what_you_can: values.isPayWhatYouCan ? 1 : 0,
                        min_per_purchase: values.minPerPurchase ?? 0,
                        max_per_purchase: values.maxPerPurchase,
                        depends_on_ticket_type_id: values.dependsOnTicketTypeId,
                        max_per_reference_ticket: values.maxPerReferenceTicket,
                    }),
                );
            }
            closeModal();
            return saved;
        },
        {
            kind: "saved",
            done: wasEditing
                ? t("ticketTypesList.changesSaved")
                : t("ticketTypesList.created"),
            errorGeneric: t("ticketTypesList.errorGeneric"),
        },
    );
}

defineExpose({
    openCreateModal,
    openEditModal,
});
</script>
