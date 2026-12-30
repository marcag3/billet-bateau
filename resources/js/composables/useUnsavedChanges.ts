import { inject, nextTick, onBeforeUnmount, onScopeDispose, provide, ref, shallowReactive, watch, type InjectionKey } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, onBeforeRouteUpdate, type RouteLocationNormalized } from 'vue-router';
import { isWritingLocally } from '../powersync/writes-in-progress';
import { askBeforeUnload } from '../pwa/page-unload';
import { useConfirmDialog } from './useConfirmDialog';

/**
 * Asks before the changes of a form are lost, when something waits for `confirmDiscard()` before it closes the form.
 *
 * During a save, the question would be wrong: giving up the changes does not stop it, and the device may still refuse
 * it. The answer waits for its end: nothing is left to lose, or the form stays and asks.
 *
 * The browser asks by itself before it closes or reloads the tab, which waits for nothing.
 *
 * @param unsaved What would be lost, one text for each line. Empty when nothing would.
 * @param isSaving Whether the form is being saved.
 */
export function useDiscardQuestion(unsaved: () => string[], isSaving: () => boolean) {
    const { t } = useI18n();
    const { confirm } = useConfirmDialog();

    let answer: Promise<boolean> | null = null;
    /** Its changes went with it, and nobody would tell the end of its save. */
    const isGone = ref(false);
    onBeforeUnmount(() => {
        isGone.value = true;
    });

    const holder = Symbol('unsaved changes');
    watch(
        () => unsaved().length > 0,
        (hasSomethingToLose) => askBeforeUnload(holder, hasSomethingToLose),
        { immediate: true, flush: 'sync' },
    );
    onScopeDispose(() => askBeforeUnload(holder, false));

    /** A form follows its saved row once the other writes of this tab are over too. */
    const mustWait = (): boolean => isSaving() || isWritingLocally.value;

    /** After the forms have followed the saved row: `unsaved()` then says what is left. */
    function endOfSave(): Promise<void> {
        return new Promise((resolve) => {
            const stop = watch(
                () => mustWait() && !isGone.value,
                (isStillSaving) => {
                    if (!isStillSaving) {
                        stop();
                        resolve();
                    }
                },
                { flush: 'post' },
            );
        });
    }

    async function ask(): Promise<boolean> {
        if (mustWait()) {
            await endOfSave();
        }
        const message = unsaved();
        if (isGone.value || message.length === 0) {
            return true;
        }

        return new Promise<boolean>((resolve) => {
            confirm({
                title: t('unsavedChanges.title'),
                message,
                okLabel: t('unsavedChanges.discard'),
                cancelLabel: t('unsavedChanges.keepEditing'),
                isDestructive: true,
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });
    }

    /** Resolves to true when nothing is left to lose. */
    function confirmDiscard(): Promise<boolean> {
        if (unsaved().length === 0) {
            return Promise.resolve(true);
        }

        answer ??= ask().finally(() => {
            answer = null;
        });

        return answer;
    }

    return { confirmDiscard };
}

/** A form that `AppForm` shows, and that something around it closes. */
export type OpenForm = {
    hasChanges: () => boolean;
    /** Its changes are being saved, or deleted. */
    isSaving: () => boolean;
};

type AskingParent = { follow: (form: OpenForm) => void };

const askingParentKey: InjectionKey<AskingParent> = Symbol('asking parent');

/** What staff gave up for a page change: two forms of the page would ask the same question one after the other. */
const givenUp = new WeakMap<RouteLocationNormalized, string>();

let isLeavingAnyway = false;

/** For a page change that the app decides, because the page is of no use to this person any more: nobody could stay. */
export async function leaveWithoutAsking(navigate: () => Promise<unknown>): Promise<void> {
    isLeavingAnyway = true;
    try {
        await navigate();
    } finally {
        isLeavingAnyway = false;
    }
}

/**
 * Asks before the page changes and loses what is typed, with the Back button of the browser or of the phone too. Whatever
 * else closes the form has to wait for `confirmDiscard()`.
 *
 * Only for `AppForm`, which asks by itself, and for a dialog or a sheet around one: it then asks for the forms in it.
 *
 * @param text What would be lost.
 * @param own What the forms do not tell. A dialog that closes keeps its form until it is out of view: `isOpen` says that
 * nothing is left to lose in it.
 */
export function useUnsavedChanges(text: () => string, own: Partial<OpenForm> & { isOpen?: () => boolean } = {}) {
    const forms = shallowReactive(new Set<Partial<OpenForm>>([own]));
    provide(askingParentKey, {
        follow: (form) => {
            forms.add(form);
            onBeforeUnmount(() => forms.delete(form));
        },
    });
    const isSaving = (): boolean => [...forms].some((form) => form.isSaving?.() ?? false);
    const hasChanges = (): boolean =>
        (own.isOpen?.() ?? true) && [...forms].some((form) => form.hasChanges?.() ?? false);
    const unsaved = (): string[] => (hasChanges() ? [text()] : []);
    const { confirmDiscard } = useDiscardQuestion(unsaved, isSaving);

    async function confirmLeaving(to: RouteLocationNormalized): Promise<boolean> {
        if (isLeavingAnyway) {
            return true;
        }
        // A page that just saved its form leaves at once, and the form learns it at the next tick.
        await nextTick();
        const [asked] = unsaved();
        if (asked === undefined || asked === givenUp.get(to)) {
            return true;
        }
        const isConfirmed = await confirmDiscard();
        // Nothing is left when it was saved meanwhile, and nobody was asked.
        const [lost] = unsaved();
        if (isConfirmed && lost !== undefined) {
            givenUp.set(to, lost);
        }

        return isConfirmed;
    }

    onBeforeRouteLeave(confirmLeaving);
    /** The same page for another day keeps its form, for another booking it does not. */
    onBeforeRouteUpdate((to, from) =>
        Object.keys(to.params).every((name) => String(to.params[name]) === String(from.params[name]))
            ? true
            : confirmLeaving(to),
    );

    return { confirmDiscard, isSaving };
}

/** For `AppForm`: the closest parent that asks does it for this form too, else the form asks by itself. */
export function useFormInPage(form: OpenForm): void {
    const parent = inject(askingParentKey, null);
    if (parent === null) {
        const { t } = useI18n();
        useUnsavedChanges(() => t('unsavedChanges.form'), form);
    } else {
        parent.follow(form);
    }
}
