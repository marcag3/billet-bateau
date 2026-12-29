import { useQuasar } from 'quasar';
import { readonly, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { getAppPowerSyncContext } from '../powersync/app-powersync.runtime';
import { isServerUnreachable, SessionChangedError } from '../services/http.client';
import { useAuthStore } from '../store/auth.store';
import { useConfirmDialog } from './useConfirmDialog';

/** Signs out only once the server confirms. Otherwise says that the session stays open, and keeps the local data. */
export function useSignOut(onSignedOut: () => Promise<unknown>) {
    const { t } = useI18n();
    const $q = useQuasar();
    const authStore = useAuthStore();
    const { outboxPendingCount, countOutboxWrites } = getAppPowerSyncContext();
    const { confirm } = useConfirmDialog();
    const isSigningOut = ref(false);
    let dismissFailure: () => void = () => undefined;

    // The server closed the session, but its answer came too late: the message is no longer true.
    watch(
        () => authStore.requiresReauthentication,
        (isRequired) => {
            if (isRequired) {
                dismissFailure();
            }
        },
    );

    function announceFailure(reasonKey: 'auth.signOutUnreachable' | 'auth.signOutSessionChanged' | 'auth.signOutFailed'): void {
        dismissFailure();
        dismissFailure = $q.notify({
            type: 'negative',
            timeout: 10_000,
            message: t(reasonKey),
            caption: outboxPendingCount.value > 0 ? t('auth.unsentChangesKept') : undefined,
            actions: [{ label: t('common.close'), color: 'white' }],
        });
    }

    async function closeSession(): Promise<void> {
        if (isSigningOut.value) {
            return;
        }

        isSigningOut.value = true;
        try {
            await authStore.logout();
        } catch (error) {
            if (error instanceof SessionChangedError) {
                announceFailure('auth.signOutSessionChanged');
            } else {
                announceFailure(isServerUnreachable(error) ? 'auth.signOutUnreachable' : 'auth.signOutFailed');
            }
            return;
        } finally {
            isSigningOut.value = false;
        }

        await onSignedOut();
    }

    /** Yes when the queue cannot be read: signing out erases it. */
    async function hasUnsentWrites(): Promise<boolean> {
        isSigningOut.value = true;
        try {
            return (await countOutboxWrites()) > 0;
        } catch (error) {
            console.error('The upload queue could not be counted:', error);
            return true;
        } finally {
            isSigningOut.value = false;
        }
    }

    async function signOut(): Promise<void> {
        if (isSigningOut.value) {
            return;
        }

        // Before the question: nobody should accept a loss for a sign-out that cannot happen.
        if (!navigator.onLine) {
            announceFailure('auth.signOutUnreachable');
            return;
        }

        if (!(await hasUnsentWrites())) {
            await closeSession();
            return;
        }

        confirm({
            title: t('common.disconnect'),
            message: t('common.disconnectUnsentChanges'),
            okLabel: t('common.disconnect'),
            cancelLabel: t('common.stayConnected'),
            isDestructive: true,
            onOk: closeSession,
        });
    }

    return { isSigningOut: readonly(isSigningOut), signOut };
}
