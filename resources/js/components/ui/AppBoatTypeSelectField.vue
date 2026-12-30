<template>
    <AppSingleSelect ref="selectRef" :model-value="modelValue" :options="optionItems" :missing-label="t('programsControl.boatTypeNotFound')"
        :label="label" :hint="hint" :disable="disable" clearable v-bind="$attrs" @update:model-value="emit('update:modelValue', $event)">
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
                :aria-label="t('boatTypesList.addNew')"
                @click="openBoatTypeFormCreate"
            />
        </template>
    </AppSingleSelect>

    <AppFormDialog v-model="boatTypeFormDialogOpen" aria-labelledby="boat-type-form-title"
        :has-changes="formRef?.hasChanges ?? false" :is-saving="formRef?.isSaving ?? false">
        <q-card v-if="boatTypeFormDialogOpen" class="w-full md:w-[560px]">
            <q-card-section>
                <h2 id="boat-type-form-title" class="text-h6 m-0">{{ boatTypeFormDialogTitle }}</h2>
                <p v-if="boatTypeFormBoatTypeId !== null && deletionReason" class="text-body2 mt-2! mb-0!">{{ deletionReason }}</p>
            </q-card-section>
            <q-card-section>
                <AppBoatTypeForm ref="formRef" :program-id="programId" :boat-type-id="boatTypeFormBoatTypeId"
                    :initial-name="boatTypeFormInitialName"
                    @success="onBoatTypeFormSuccess" />
            </q-card-section>
        </q-card>
    </AppFormDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, toRef, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { deleteUnused } from '../../powersync/deletions';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { useChangeAnnouncement } from '../../composables/useChangeAnnouncement';
import { useDeletionBlocks } from '../../composables/useDeletionBlocks';
import type { SelectOption } from '../../composables/useSelectChoices';
import { useProgramBoatTypes } from '../../composables/useProgramBoatTypes';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import AppSingleSelect from '../molecules/AppSingleSelect.vue';
import AppBoatTypeForm from '../molecules/AppBoatTypeForm.vue';

const props = defineProps<{
    modelValue: string | null;
    programId: string;
    label: string;
    hint?: string;
    disable?: boolean;
}>();

const emit = defineEmits<{
    (e: 'update:modelValue', value: string | null): void;
}>();

const { t } = useI18n();
const { confirm } = useConfirmDialog();
const { saveAndAnnounce } = useChangeAnnouncement();
const { deletionBlockOf } = useDeletionBlocks('boat_types');

const programIdRef = toRef(props, 'programId');
const { data: boatTypes } = useProgramBoatTypes(programIdRef);

const optionItems = computed(() =>
    boatTypes.value && boatTypes.value.map((bt) => ({
        label: String(bt.name ?? ''),
        value: String(bt.id),
    })),
);
const selectedOption = computed(() =>
    optionItems.value?.find((option) => option.value === props.modelValue),
);
const selectedDeletionBlock = computed(() => selectedOption.value && deletionBlockOf(selectedOption.value.value));
const deletionReason = computed(() => (selectedDeletionBlock.value ? t(selectedDeletionBlock.value) : undefined));
const selectRef = useTemplateRef('selectRef');
const formRef = useTemplateRef<InstanceType<typeof AppBoatTypeForm>>('formRef');

const boatTypeFormDialogOpen = ref(false);
const boatTypeFormBoatTypeId = ref<string | null>(null);
const boatTypeFormInitialName = ref('');

const boatTypeFormDialogTitle = computed(() =>
    boatTypeFormBoatTypeId.value != null && boatTypeFormBoatTypeId.value.length > 0
        ? t('boatTypesList.editBoatType')
        : t('boatTypesList.addNew'),
);

function openBoatTypeFormCreate(): void {
    boatTypeFormBoatTypeId.value = null;
    boatTypeFormInitialName.value = '';
    boatTypeFormDialogOpen.value = true;
}

function closeBoatTypeFormDialog(): void {
    boatTypeFormDialogOpen.value = false;
}

function onBoatTypeFormSuccess(payload: { id: string; mode: 'create' | 'edit' }): void {
    closeBoatTypeFormDialog();
    if (payload.mode === 'create') {
        emit('update:modelValue', payload.id);
    }
}

function onEdit(option: SelectOption) {
    boatTypeFormBoatTypeId.value = option.value;
    boatTypeFormInitialName.value = option.label;
    boatTypeFormDialogOpen.value = true;
}

// --- Delete ---
function onDelete(option: SelectOption) {
    confirm({
        title: t('boatTypesList.deleteConfirmTitle'),
        message: t('boatTypesList.deleteConfirmMessage', { name: option.label }),
        okLabel: t('common.delete'),
        cancelLabel: t('common.keep'),
        isDestructive: true,
        onOk: async () => {
            await saveAndAnnounce(
                async () => {
                    const saved = await deleteUnused('boat_types', option.value);
                    emit('update:modelValue', null);
                    // The button that had the focus is gone.
                    void nextTick(() => selectRef.value?.focus());
                    return saved;
                },
                {
                    kind: 'deleted',
                    done: t('boatTypesList.deleted'),
                    errorGeneric: t('boatTypesList.errorGeneric'),
                },
            );
        },
    });
}
</script>
