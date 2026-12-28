<template>
    <!-- eslint-disable-next-line vue/no-restricted-syntax -- Only during a save: the device may still refuse the typed text. -->
    <q-dialog ref="dialogRef" role="alertdialog" aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message" :persistent="isSaving" :no-backdrop-dismiss="!isShown"
        @show="isShown = true" @before-hide="isClosing = true" @hide="onHide">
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
import { computed, onScopeDispose, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import type { ConfirmDialogTextField } from '../../composables/useConfirmDialog';
import { useSaveThenClose } from '../../composables/useSaveThenClose';
import { useDiscardQuestion } from '../../composables/useUnsavedChanges';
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
    /** Sends the text, and returns whether the question can close. */
    onText?: (text: string) => Promise<boolean>;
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

/** From its first moment, for the page that follows: nobody can answer any more. */
const isClosing = ref(false);

const { isSaving, isRefused, send } = useSaveThenClose(onDialogOK);

if (props.textField) {
    const { t } = useI18n();
    // The question is outside of the page, which cannot guard it. A text that was never sent goes with the page.
    const { confirmDiscard } = useDiscardQuestion(
        () => (!isClosing.value && (isSaving.value || isRefused.value) ? [t('unsavedChanges.form')] : []),
        () => isSaving.value,
    );
    onScopeDispose(useRouter().beforeEach((to, from) => to.path === from.path || confirmDiscard()));
}

function onCancelClick(): void {
    if (!isSaving.value) {
        onDialogCancel();
    }
}

function onOkClick(): void {
    if ((!isShown.value && isGuarded.value) || !(textFieldRef.value?.validate() ?? true)) {
        return;
    }
    void send(async () => props.onText?.(cleanText(text.value)) ?? true);
}
</script>
