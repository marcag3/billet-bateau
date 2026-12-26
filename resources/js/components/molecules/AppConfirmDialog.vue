<template>
    <q-dialog ref="dialogRef" role="alertdialog" aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message" :no-backdrop-dismiss="!isShown" @show="isShown = true" @hide="onHide">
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
                <q-input v-model="text" outlined counter autocomplete="off" :label="textField.label"
                    :hint="textField.hint" :maxlength="textField.maxLength" />
            </q-card-section>

            <q-card-actions align="right" class="gap-y-2">
                <q-btn flat no-caps color="primary" class="min-h-11!" :label="cancelLabel"
                    :data-autofocus="isGuarded || undefined" @click="onDialogCancel" />
                <q-btn unelevated no-caps :color="isDestructive ? 'negative' : 'primary'" class="min-h-11!"
                    :label="okLabel" :data-autofocus="!isGuarded || undefined" @click="onOkClick" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { useDialogPluginComponent } from 'quasar';
import { computed, ref } from 'vue';
import type { ConfirmDialogTextField } from '../../composables/useConfirmDialog';
import { keepFocusNear } from '../../utilities/focus-after-removal';

const props = defineProps<{
    title: string;
    message: string | string[];
    okLabel: string;
    cancelLabel: string;
    isDestructive: boolean;
    startsOnCancel?: boolean;
    textField?: ConfirmDialogTextField;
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

const isGuarded = computed(() => props.isDestructive || props.startsOnCancel);

/** False while the dialog opens: the second tap of a double tap could land on a guarded button, or beside the dialog. */
const isShown = ref(false);

function onOkClick(): void {
    if (isShown.value || !isGuarded.value) {
        onDialogOK(text.value.trim());
    }
}
</script>
