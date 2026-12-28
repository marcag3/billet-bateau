<template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- Only while a typed text is saved, like `AppFormDialog`. -->
    <q-dialog ref="dialogRef" role="alertdialog" aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message" :persistent="isSaving" :no-backdrop-dismiss="!isShown"
        @show="isShown = true" @hide="onHide">
        <q-card class="q-dialog-plugin">
            <q-card-section>
                <h2 id="confirm-dialog-title" class="text-h6 m-0">{{ title }}</h2>
            </q-card-section>

            <q-card-section class="q-pt-none wrap-break-word">
                <div id="confirm-dialog-message">
                    <p v-for="(line, index) in lines" :key="index" class="mb-2! last:mb-0!">{{ line }}</p>
                </div>
            </q-card-section>

            <q-card-section v-if="textField" class="q-pt-none">
                <AppLimitedInput ref="textFieldRef" v-model="text" outlined autocomplete="off" :label="textField.label"
                    :hint="textField.hint" :max-length="textField.maxLength" />
            </q-card-section>

            <q-card-actions align="right" class="gap-y-2">
                <q-btn flat no-caps color="primary" class="min-h-11!" :label="cancelLabel"
                    :data-autofocus="isGuarded || undefined" @click="onCancelClick" />
                <q-btn unelevated no-caps :color="isDestructive ? 'negative' : 'primary'" class="min-h-11!"
                    :label="okLabel" :loading="isSaving" :data-autofocus="!isGuarded || undefined" @click="onOkClick" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { useDialogPluginComponent } from 'quasar';
import { computed, ref, useTemplateRef } from 'vue';
import type { ConfirmDialogTextField } from '../../composables/useConfirmDialog';
import { cleanText } from '../../utilities/clean-text';
import { keepFocusNear } from '../../utilities/focus-after-removal';
import AppLimitedInput from '../ui/AppLimitedInput.vue';

const props = defineProps<{
    title: string;
    message: string | string[];
    okLabel: string;
    cancelLabel: string;
    isDestructive: boolean;
    startsOnCancel?: boolean;
    textField?: ConfirmDialogTextField;
    /** Sends the text, and returns whether it is saved: the dialog only closes then. */
    send?: (text: string) => Promise<boolean>;
}>();

defineEmits([...useDialogPluginComponent.emits]);

const { dialogRef, onDialogHide, onDialogOK, onDialogCancel } = useDialogPluginComponent();

const restoreFocus = keepFocusNear(document.activeElement);

function onHide(): void {
    onDialogHide();
    restoreFocus();
}

const lines = computed(() => [props.message].flat());

const text = ref('');
const textFieldRef = useTemplateRef<InstanceType<typeof AppLimitedInput>>('textFieldRef');

const isGuarded = computed(() => props.isDestructive || props.startsOnCancel);

/** False while the dialog opens: the second tap of a double tap could land on a guarded button, or beside the dialog. */
const isShown = ref(false);

const isSaving = ref(false);
/** The buttons stay a moment once the dialog closes: a double click counts once. */
let isAnswered = false;

function onCancelClick(): void {
    if (!isSaving.value) {
        onDialogCancel();
    }
}

async function onOkClick(): Promise<void> {
    if (isAnswered || (!isShown.value && isGuarded.value) || !(textFieldRef.value?.validate() ?? true)) {
        return;
    }
    isAnswered = true;
    if (props.send) {
        let isSaved = false;
        isSaving.value = true;
        try {
            isSaved = await props.send(cleanText(text.value));
        } finally {
            isSaving.value = false;
            isAnswered = isSaved;
        }
    }
    if (isAnswered) {
        onDialogOK();
    }
}
</script>
