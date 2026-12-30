import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { failedLists } from '../powersync/failed-lists';
import type { SelectOption } from './useSelectChoices';

/**
 * Whether a trip can leave with the chosen boats. It needs one while staff can choose one. Otherwise it leaves without:
 * the server keeps every departure, and staff add the boat later.
 *
 * @param options Null while they load, and when they could not.
 */
export function useDepartureBoats(boatIds: () => readonly string[], options: () => readonly SelectOption[] | null) {
    const { t } = useI18n();

    /** Why it leaves without a boat, to show before the click. Null when it has one, or when staff can choose one. */
    const noBoatNotice = computed((): string | null => {
        const boats = options();
        if (boatIds().length > 0) {
            return null;
        }
        if (boats === null) {
            return failedLists.value.has('boats') ? t('programsControl.departWithoutBoatList') : null;
        }
        return boats.some(({ isRetired }) => !isRetired) ? null : t('programsControl.departWithoutBoat');
    });

    /** What to tell staff who try to leave without a boat. Null when the trip can leave. */
    const boatsBlock = computed((): string | null =>
        boatIds().length > 0 || noBoatNotice.value !== null ? null : t('programsControl.boatsRequired'),
    );

    return { noBoatNotice, boatsBlock };
}
