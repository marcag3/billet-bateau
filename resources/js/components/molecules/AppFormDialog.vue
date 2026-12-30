<template>
    <!-- Every way to close it goes through `onOpenUpdate`, which may keep it open. -->
    <q-dialog :model-value="isOpen" :no-route-dismiss="!closesOnRouteChange" :maximized="maximized" :transition-show="transitionShow"
        :transition-hide="transitionHide" :aria-labelledby="ariaLabelledby" @update:model-value="onOpenUpdate">
        <slot />
    </q-dialog>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useUnsavedChanges } from '../../composables/useUnsavedChanges';

/**
 * A dialog with a form. Escape, a click outside and the buttons with `v-close-popup` close it, and ask first when
 * that loses changes. Setting the model to false, as after a save, closes it without asking.
 */
const props = defineProps<{
    /** The id of its title. */
    ariaLabelledby: string;
    /** What would be lost, for the question. */
    unsavedText?: string;
    /** For a content without `AppForm`, which tells both by itself. */
    hasChanges?: boolean;
    /** It stays open meanwhile. */
    isSaving?: boolean;
    /** For one that belongs to its page, once nothing is left to lose. Otherwise the page or the form decides. */
    closesOnRouteChange?: boolean;
    maximized?: boolean;
    transitionShow?: string;
    transitionHide?: string;
}>();

const isOpen = defineModel<boolean>({ required: true });

const { t } = useI18n();

const { confirmDiscard, isSaving: isFormSaving } = useUnsavedChanges(() => props.unsavedText ?? t('unsavedChanges.form'), {
    isOpen: () => isOpen.value === true,
    hasChanges: () => props.hasChanges,
    isSaving: () => props.isSaving,
});

async function onOpenUpdate(open: boolean): Promise<void> {
    if (open || (!isFormSaving() && (await confirmDiscard()))) {
        isOpen.value = open;
    }
}

defineExpose({ confirmDiscard });
</script>
