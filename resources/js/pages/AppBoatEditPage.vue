<template>
    <AppEntityEditPageLayout :title="t('boatsList.editPageTitle')" :back-to="backTo"
        :back-label="t('boatsList.backToList')">
        <template v-if="currentBoat && boatSwitcherOptions.length > 0" #quickNav>
            <AppCardSection :label="t('boatsList.quickNavLabel')">
                <div class="row items-center gap-2 flex-wrap">
                    <div class="col-12 col-sm-auto">
                        <q-btn flat round dense icon="chevron_left" :aria-label="t('boatsList.previousBoat')"
                            :disable="!neighbors.prev" @click="goPrev" />
                    </div>
                    <q-select class="col-12 col-sm" :model-value="String(boatId)" :options="boatSwitcherOptions"
                        emit-value map-options dense outlined :label="t('boatsList.name')"
                        @update:model-value="onSwitchBoat" />
                    <div class="col-12 col-sm-auto">
                        <q-btn flat round dense icon="chevron_right" :aria-label="t('boatsList.nextBoat')"
                            :disable="!neighbors.next" @click="goNext" />
                    </div>
                    <div v-if="neighbors.total > 0 && neighbors.index >= 0" class="col-12 text-caption text-grey-9">
                        {{
                            t("boatsList.positionInList", {
                                index: neighbors.index + 1,
                                total: neighbors.total,
                            })
                        }}
                    </div>
                </div>
            </AppCardSection>
        </template>

        <q-banner v-if="showNotFound" class="bg-warning text-dark mb-4" rounded>
            {{ t("boatsList.notFound") }}
            <template #action>
                <q-btn color="primary" flat :label="t('boatsList.backToList')" :to="backTo" />
            </template>
        </q-banner>

        <AppCardSection v-else-if="currentBoat" :label="formSectionLabel">
            <q-form ref="formRef" @submit.prevent="onSubmit">
                <div class="column gap-4">
                    <q-input v-model="editName" v-bind="editNameProps" outlined :label="t('boatsList.name')"
                        :disable="isSubmitting || isDeleting" />
                    <AppWholeNumberField v-model="editCapacity" v-bind="editCapacityProps" outlined
                        :label="t('boatsList.capacity')" :hint="t('boatsList.capacityHint')"
                        :disable="isSubmitting || isDeleting" />
                    <q-input v-model="editNotes" v-bind="editNotesProps" type="textarea" autogrow outlined
                        :label="t('boatsList.notes')" :disable="isSubmitting || isDeleting" />
                    <AppBoatTypeSelectField v-model="editBoatTypeId" v-bind="editBoatTypeIdProps"
                        :program-id="programId" :label="t('boatsList.boatType')"
                        :disable="isSubmitting || isDeleting" />
                    <div class="row gap-2">
                        <q-btn color="primary" type="submit" :label="t('boatsList.saveChanges')" :loading="isSubmitting"
                            :disable="isDeleting" />
                        <q-btn flat color="negative" icon="delete" :label="t('boatsList.delete')"
                            :disable="isSubmitting || isDeleting" @click="confirmDelete" />
                    </div>
                </div>
            </q-form>
        </AppCardSection>
    </AppEntityEditPageLayout>
</template>

<script setup lang="ts">
import { useForm } from "vee-validate";
import { computed, ref, useTemplateRef } from "vue";
import { useI18n } from "vue-i18n";
import { useQuasar, type QForm } from "quasar";
import { useRoute, useRouter } from "vue-router";
import {
    createBoatCreateFormSchema,
    type BoatCreateFormValues,
} from "../models/boats/boats.validation";
import { focusFirstInvalidField } from "../validation/focus-first-invalid-field";
import { createQuasarFieldBinder } from "../validation/quasar-vee-fields";
import { useLiveQuery } from "../composables/useLiveQuery";
import { eq } from "@tanstack/db";
import { getAppPowerSyncContext } from "../powersync/app-powersync.runtime";
import { rowsSoFar } from "../powersync/live-query-casts";
import { writeLocally } from "../powersync/local-writes";

const powersync = getAppPowerSyncContext();
import { useConfirmDialog } from "../composables/useConfirmDialog";
import { useNotifyAsyncAction } from "../composables/useNotifyAsyncAction";
import { useSavedValues } from "../composables/useSavedValues";
import { useNotifyErrorFromCatch } from "../composables/useNotifyErrorFromCatch";
import AppEntityEditPageLayout from "../layouts/AppEntityEditPageLayout.vue";
import AppCardSection from "../components/ui/AppCardSection.vue";
import AppBoatTypeSelectField from "../components/ui/AppBoatTypeSelectField.vue";
import AppWholeNumberField from "../components/ui/AppWholeNumberField.vue";

const { t } = useI18n();
const $q = useQuasar();
const route = useRoute();
const router = useRouter();
const { confirm } = useConfirmDialog();
const { runWithNotify } = useNotifyAsyncAction();
const { notifyError } = useNotifyErrorFromCatch();
const boatsCollection = powersync.collections.boats;

const programId = computed(() => String(route.params.programId ?? "").trim());
const boatId = computed(() => String(route.params.boatId ?? "").trim());

const { data: boats } = useLiveQuery(
    (queryBuilder) => {
        const col = boatsCollection.value;
        const pid = programId.value;
        if (!col || pid.length === 0) return undefined;
        return queryBuilder
            .from({ b: col })
            .where(({ b }) => eq(b.program_id, pid));
    },
    [boatsCollection, programId],
);

const currentBoat = computed(() => {
    const id = boatId.value;
    if (id.length === 0) return null;
    return boats.value?.find((b) => String(b.id) === id) ?? null;
});

const neighbors = computed(() => {
    const id = boatId.value;
    const ids = boatSwitcherOptions.value.map(({ value }) => value);
    const idx = id.length === 0 ? -1 : ids.indexOf(id);
    if (idx < 0)
        return { prev: null, next: null, index: -1, total: ids.length };
    return {
        prev: idx > 0 ? String(ids[idx - 1]) : null,
        next: idx < ids.length - 1 ? String(ids[idx + 1]) : null,
        index: idx,
        total: ids.length,
    };
});

const isDeleting = ref(false);

const backTo = computed(() => ({
    name: "boats.list" as const,
    params: { programId: programId.value },
}));

// currentBoat and neighbors are computed above from allBoats

const showNotFound = computed(
    () =>
        boats.value !== null &&
        boatId.value.length > 0 &&
        currentBoat.value == null,
);

const formSectionLabel = computed(() => {
    const b = currentBoat.value;
    if (b) {
        return String(b.name ?? t("boatsList.editPageTitle"));
    }
    return t("boatsList.editPageTitle");
});

/** They show with the boat of the page, which is loaded with them. */
const boatSwitcherOptions = computed(() =>
    rowsSoFar(boats.value).map((b) => ({
        label: String(b.name ?? ""),
        value: String(b.id),
    })),
);

const formRef = useTemplateRef<QForm>("formRef");
const editSchema = createBoatCreateFormSchema(t, () => currentBoat.value);
const form = useForm<BoatCreateFormValues>({
    validationSchema: editSchema,
    initialValues: {
        name: "",
        capacity: null,
        notes: "",
        boatTypeId: null,
    } as unknown as BoatCreateFormValues,
});
const { handleSubmit, defineField, isSubmitting } = form;

const quasarField = createQuasarFieldBinder(defineField);

const [editName, editNameProps] = quasarField("name");
const [editCapacity, editCapacityProps] = quasarField("capacity");
const [editNotes, editNotesProps] = quasarField("notes");
const [editBoatTypeId, editBoatTypeIdProps] = quasarField("boatTypeId");

useSavedValues(form, () => {
    const b = currentBoat.value;
    if (!b) {
        return null;
    }
    return {
        id: String(b.id),
        values: {
            name: String(b.name ?? ""),
            capacity:
                b.capacity === null || b.capacity === undefined
                    ? null
                    : Number(b.capacity),
            notes: String(b.notes ?? ""),
            boatTypeId:
                b.boat_type_id == null || String(b.boat_type_id).length === 0
                    ? null
                    : String(b.boat_type_id),
        } as BoatCreateFormValues,
    };
});

function onSwitchBoat(nextId: string | null | undefined) {
    if (nextId == null || String(nextId) === String(boatId.value)) {
        return;
    }
    void router.push({
        name: "boats.edit",
        params: { programId: programId.value, boatId: String(nextId) },
    });
}

function goPrev() {
    const p = neighbors.value.prev;
    if (p) {
        onSwitchBoat(p);
    }
}

function goNext() {
    const n = neighbors.value.next;
    if (n) {
        onSwitchBoat(n);
    }
}

const submit = handleSubmit(async (values: BoatCreateFormValues) => {
    const id = boatId.value;
    if (id.length === 0) {
        return;
    }
    await runWithNotify(
        async () => {
            const notes = String(values.notes ?? "").trim();
            const nextType = values.boatTypeId;
            const nextTypeId =
                nextType != null && String(nextType).length > 0
                    ? String(nextType)
                    : null;
            await writeLocally("boats", (boats) =>
                boats.update(id, (draft) => {
                    draft.name = String(values.name).trim();
                    draft.capacity = values.capacity;
                    draft.notes = notes.length > 0 ? notes : null;
                    draft.boat_type_id = nextTypeId;
                }),
            );
        },
        {
            successMessage: t("boatsList.changesSaved"),
            errorGeneric: t("boatsList.errorGeneric"),
        },
    );
});

async function onSubmit(event?: Event): Promise<void> {
    await submit(event);
    await focusFirstInvalidField(formRef.value);
}

function confirmDelete() {
    const b = currentBoat.value;
    if (!b) {
        return;
    }
    confirm({
        title: t("boatsList.deleteConfirmTitle"),
        message: t("boatsList.deleteConfirmMessage", {
            name: String(b.name ?? ""),
        }),
        okLabel: t("common.delete"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            isDeleting.value = true;
            try {
                await writeLocally("boats", (boats) => boats.delete(String(b.id)));
                $q.notify({
                    type: "positive",
                    message: t("boatsList.deleted"),
                });
                await router.push({
                    name: "boats.list",
                    params: { programId: programId.value },
                });
            } catch (e) {
                notifyError(e, t("boatsList.errorGeneric"));
            } finally {
                isDeleting.value = false;
            }
        },
    });
}
</script>
