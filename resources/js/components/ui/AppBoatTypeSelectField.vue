<template>
    <AppMapSelect ref="selectRef" :model-value="modelValue" :options="optionItems" :label="label" :hint="hint" :disable="disable" v-bind="$attrs"
        @update:model-value="onModelValueUpdate">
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
                    v-if="selectedOption.unused"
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
    </AppMapSelect>

    <AppFormDialog v-model="boatTypeFormDialogOpen" aria-labelledby="boat-type-form-title"
        :has-changes="formRef?.hasChanges ?? false" :is-saving="formRef?.isSaving ?? false">
        <q-card v-if="boatTypeFormDialogOpen" class="w-full md:w-[560px]">
            <q-card-section>
                <h2 id="boat-type-form-title" class="text-h6 m-0">{{ boatTypeFormDialogTitle }}</h2>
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
import { useQuasar } from 'quasar';
import { eq } from '@tanstack/db';
import { useLiveQuery } from '@tanstack/vue-db';
import { getAppPowerSyncContext } from "../../powersync/app-powersync.runtime";

const powersync = getAppPowerSyncContext();
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { useNotifyErrorFromCatch } from '../../composables/useNotifyErrorFromCatch';
import { useProgramBoatTypes } from '../../composables/useProgramBoatTypes';
import AppFormDialog from '../molecules/AppFormDialog.vue';
import AppMapSelect from '../molecules/AppMapSelect.vue';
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

function onModelValueUpdate(
    value: string | number | null | undefined,
): void {
    if (value == null || value === '') {
        emit('update:modelValue', null);
        return;
    }
    emit('update:modelValue', String(value));
}

const { t } = useI18n();
const $q = useQuasar();
const { confirm } = useConfirmDialog();
const { notifyError } = useNotifyErrorFromCatch();

const boatTypesCollection = powersync.collections.boat_types;
const boatsCollection = powersync.collections.boats;

const programIdRef = toRef(props, 'programId');
const { data: boatTypes } = useProgramBoatTypes(programIdRef);

const { data: boats } = useLiveQuery(
    (queryBuilder) => {
        const col = boatsCollection.value;
        const pid = programIdRef.value.trim();
        if (!col || pid.length === 0) return undefined;
        return queryBuilder
            .from({ b: col })
            .where(({ b }) => eq(b.program_id, pid));
    },
    [boatsCollection, programIdRef],
);

const usedTypeIds = computed(() => {
    const list = boats.value ?? [];
    const ids = new Set<string>();
    for (const b of list) {
        const btId = b.boat_type_id;
        if (btId != null && String(btId).length > 0) {
            ids.add(String(btId));
        }
    }
    return ids;
});

const optionItems = computed(() =>
    (boatTypes.value ?? []).map((bt) => ({
        label: String(bt.name ?? ''),
        value: String(bt.id),
        unused: !usedTypeIds.value.has(String(bt.id)),
    })),
);
const selectedOption = computed(() =>
    optionItems.value.find((option) => option.value === props.modelValue),
);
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
    $q.notify({
        type: 'positive',
        message:
            payload.mode === 'create'
                ? t('boatTypesList.created')
                : t('boatTypesList.updated'),
    });
    if (payload.mode === 'create') {
        emit('update:modelValue', payload.id);
    }
}

function onEdit(option: { value: string; label: string }) {
    boatTypeFormBoatTypeId.value = option.value;
    boatTypeFormInitialName.value = option.label;
    boatTypeFormDialogOpen.value = true;
}

// --- Delete ---
function onDelete(option: { value: string; label: string }) {
    confirm({
        title: t('boatTypesList.deleteConfirmTitle'),
        message: t('boatTypesList.deleteConfirmMessage', { name: option.label }),
        okLabel: t('common.delete'),
        cancelLabel: t('common.keep'),
        isDestructive: true,
        onOk: async () => {
            try {
                const col = boatTypesCollection.value;
                if (!col) return;
                await col.delete(option.value).isPersisted.promise;
                void powersync.refreshOutboxSnapshot();
                emit('update:modelValue', null);
                // The button that had the focus is gone.
                void nextTick(() => selectRef.value?.focus());
                $q.notify({
                    type: 'positive',
                    message: t('boatTypesList.deleted'),
                });
            } catch (e) {
                notifyError(e, t('boatTypesList.errorGeneric'));
            }
        },
    });
}
</script>
