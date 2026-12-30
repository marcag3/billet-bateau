import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { hasFailedList } from '../powersync/given-up-lists';
import type { SelectOption } from './useSelectChoices';

/**
 * Whether a trip can leave with the chosen boats. It needs one while staff can choose one. Otherwise it leaves without:
 * the server keeps every departure, and staff add the boat later.
 *
 * @param boatIds Null when the planned ones could not load: nobody chooses then, and they stay as they are.
 * @param options Null while they load, and when they could not.
 */
export function useDepartureBoats(boatIds: () => readonly string[] | null, options: () => readonly SelectOption[] | null) {
    const { t } = useI18n();

    /** Why it leaves without a boat, to show before the click. Null when it has one, or when staff can choose one. */
    const noBoatNotice = computed((): string | null => {
        const boats = options();
        const chosenIds = boatIds();
        if (chosenIds === null) {
            return t('programsControl.departWithoutPlannedBoats');
        }
        if (chosenIds.length > 0) {
            return null;
        }
        if (boats === null) {
            return hasFailedList('boats') ? t('programsControl.departWithoutBoatList') : null;
        }
        return boats.some(({ isRetired }) => !isRetired) ? null : t('programsControl.departWithoutBoat');
    });

    /** What to tell staff who try to leave without a boat. Null when the trip can leave. */
    const boatsBlock = computed((): string | null =>
        boatIds()?.length === 0 && noBoatNotice.value === null ? t('programsControl.boatsRequired') : null,
    );

    return { noBoatNotice, boatsBlock };
}
