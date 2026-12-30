import { useI18n } from 'vue-i18n';
import { writeLocally, type SavedChange } from '../powersync/local-writes';
import { useChangeAnnouncement } from './useChangeAnnouncement';
import { useConfirmDialog } from './useConfirmDialog';

type Retirable = { id: string; name: string };
type RetirementDraft = { retired_at?: string | null };

/**
 * Staff retire a boat or a guide rather than erase it: the departures that have it, past or made offline by another
 * device, keep it. Nobody can choose it for a new one until it is put back.
 */
export function useRetirement(table: 'boats' | 'guides') {
    const { t } = useI18n();
    const { confirm } = useConfirmDialog();
    const { saveAndAnnounce } = useChangeAnnouncement();

    function writeRetiredAt(id: string, retiredAt: string | null): Promise<SavedChange<unknown>> {
        const change = (draft: RetirementDraft): void => {
            draft.retired_at = retiredAt;
        };

        return table === 'boats'
            ? writeLocally('boats', (boats) => boats.update(id, change))
            : writeLocally('guides', (guides) => guides.update(id, change));
    }

    function confirmRetire({ id, name }: Retirable): void {
        confirm({
            title: t('retirement.confirmTitle', { name }),
            message: t('retirement.confirmMessage', { name }),
            okLabel: t('retirement.retire'),
            cancelLabel: t('retirement.keep'),
            isDestructive: false,
            onOk: () =>
                saveAndAnnounce(() => writeRetiredAt(id, new Date().toISOString()), {
                    kind: 'saved',
                    done: t('retirement.retireDone', { name }),
                    errorGeneric: t('retirement.errorGeneric'),
                }),
        });
    }

    async function putBack({ id, name }: Retirable): Promise<void> {
        await saveAndAnnounce(() => writeRetiredAt(id, null), {
            kind: 'saved',
            done: t('retirement.putBackDone', { name }),
            errorGeneric: t('retirement.errorGeneric'),
        });
    }

    return { confirmRetire, putBack };
}
