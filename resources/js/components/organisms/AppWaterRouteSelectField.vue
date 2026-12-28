<template>
    <AppMapSelect
        ref="selectRef"
        :model-value="modelValue"
        :options="optionItems"
        :label="label"
        :hint="deletionReason ?? hint"
        :disable="disable"
        v-bind="$attrs"
        @update:model-value="onModelValueUpdate"
    >
        <template #after>
            <template v-if="selectedOption">
                <q-btn
                    flat
                    round
                    dense
                    icon="edit"
                    :aria-label="t('common.actionNamed', { action: t('common.edit'), name: selectedOption.label })"
                    :disable="disable"
                    @click="onEdit(selectedOption)"
                />
                <q-btn
                    v-if="selectedDeletionBlock === null"
                    flat
                    round
                    dense
                    icon="delete"
                    color="negative"
                    :aria-label="t('common.actionNamed', { action: t('common.delete'), name: selectedOption.label })"
                    :disable="disable"
                    @click="onDelete(selectedOption)"
                />
            </template>
            <q-btn
                flat
                round
                dense
                icon="add"
                :aria-label="t('waterRoutesList.addNew')"
                @click="openWaterRouteFormCreate"
            />
        </template>
    </AppMapSelect>

    <AppFormDialog v-model="waterRouteFormDialogOpen" aria-labelledby="water-route-form-title"
        :has-changes="formRef?.hasChanges ?? false" :is-saving="formRef?.isSaving ?? false">
        <q-card v-if="waterRouteFormDialogOpen" style="min-width: 320px">
            <q-card-section>
                <h2 id="water-route-form-title" class="text-h6 m-0">{{ waterRouteFormDialogTitle }}</h2>
            </q-card-section>
            <q-card-section>
                <AppWaterRouteForm
                    ref="formRef"
                    :program-id="programId"
                    :water-route-id="waterRouteFormWaterRouteId"
                    @success="onWaterRouteFormSuccess"
                />
            </q-card-section>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, toRef, useTemplateRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { deleteUnused } from "../../powersync/deletions";
import { useConfirmDialog } from "../../composables/useConfirmDialog";
import { useChangeAnnouncement } from "../../composables/useChangeAnnouncement";
import { useDeletionBlocks } from "../../composables/useDeletionBlocks";
import { useProgramProducts } from "../../composables/useProgramProducts";
import { useProgramWaterRoutes } from "../../composables/useProgramWaterRoutes";
import AppFormDialog from "../molecules/AppFormDialog.vue";
import AppMapSelect from "../molecules/AppMapSelect.vue";
import AppWaterRouteForm from "../molecules/AppWaterRouteForm.vue";

const props = defineProps<{
    modelValue: string | null;
    programId: string;
    label: string;
    hint?: string;
    disable?: boolean;
}>();

const emit = defineEmits<{
    (e: "update:modelValue", value: string | null): void;
}>();

function onModelValueUpdate(
    value: string | number | null | undefined,
): void {
    if (value == null || value === "") {
        emit("update:modelValue", null);
        return;
    }
    emit("update:modelValue", String(value));
}

const { t } = useI18n();
const { confirm } = useConfirmDialog();
const { saveAndAnnounce } = useChangeAnnouncement();
const { deletionBlockOf } = useDeletionBlocks("water_routes");

const programIdRef = toRef(props, "programId");
const { data: waterRoutes } = useProgramWaterRoutes(programIdRef);

const { data: products } = useProgramProducts(programIdRef);

/** Null until the products are loaded: a route is not unused before. */
const usedWaterRouteIds = computed(() => {
    if (products.value === null) {
        return null;
    }
    const ids = new Set<string>();
    for (const product of products.value) {
        const waterRouteId = product.water_route_id;
        if (waterRouteId != null && String(waterRouteId).trim() !== "") {
            ids.add(String(waterRouteId));
        }
    }
    return ids;
});

const optionItems = computed(() =>
    waterRoutes.value && waterRoutes.value.map((wr) => ({
        label: String(wr.name ?? ""),
        value: String(wr.id),
        unused: usedWaterRouteIds.value?.has(String(wr.id)) === false,
    })),
);
const selectedOption = computed(() =>
    optionItems.value?.find((option) => option.value === props.modelValue),
);
/**
 * As `deletionBlockOf()`, for the chosen route. The deletion takes a route off its products, so it is only offered,
 * and only refused in words, when none has it.
 */
const selectedDeletionBlock = computed(() =>
    selectedOption.value?.unused ? deletionBlockOf(selectedOption.value.value) : undefined,
);
const deletionReason = computed(() =>
    selectedDeletionBlock.value ? t(selectedDeletionBlock.value) : undefined,
);
const selectRef = useTemplateRef("selectRef");
const formRef = useTemplateRef<InstanceType<typeof AppWaterRouteForm>>("formRef");

const waterRouteFormDialogOpen = ref(false);
const waterRouteFormWaterRouteId = ref<string | null>(null);

const waterRouteFormDialogTitle = computed(() =>
    waterRouteFormWaterRouteId.value != null &&
    waterRouteFormWaterRouteId.value.length > 0
        ? t("waterRoutesList.editTitle")
        : t("waterRoutesList.addNew"),
);

function openWaterRouteFormCreate(): void {
    waterRouteFormWaterRouteId.value = null;
    waterRouteFormDialogOpen.value = true;
}

function closeWaterRouteFormDialog(): void {
    waterRouteFormDialogOpen.value = false;
}

function onWaterRouteFormSuccess(payload: {
    id: string;
    mode: "create" | "edit";
}): void {
    closeWaterRouteFormDialog();
    if (payload.mode === "create") {
        emit("update:modelValue", payload.id);
    }
}

function onEdit(option: { value: string }): void {
    waterRouteFormWaterRouteId.value = option.value;
    waterRouteFormDialogOpen.value = true;
}

function onDelete(option: { value: string; label: string }): void {
    confirm({
        title: t("waterRoutesList.deleteConfirmTitle"),
        message: t("waterRoutesList.deleteConfirmMessage", { name: option.label }),
        okLabel: t("common.delete"),
        cancelLabel: t("common.keep"),
        isDestructive: true,
        onOk: async () => {
            await saveAndAnnounce(
                async () => {
                    const saved = await deleteUnused("water_routes", option.value);
                    emit("update:modelValue", null);
                    // The button that had the focus is gone.
                    void nextTick(() => selectRef.value?.focus());
                    return saved;
                },
                {
                    kind: "deleted",
                    done: t("waterRoutesList.deleted"),
                    errorGeneric: t("waterRoutesList.errorGeneric"),
                },
            );
        },
    });
}

watch(
    () => [props.modelValue, optionItems.value] as const,
    ([selected, options]) => {
        const selectedId = selected == null ? "" : String(selected).trim();
        // Before the options are loaded, the choice is not gone.
        if (selectedId.length === 0 || options === null) {
            return;
        }
        const exists = options.some((opt) => String(opt.value) === selectedId);
        if (!exists) {
            emit("update:modelValue", null);
        }
    },
    { immediate: true },
);
</script>
