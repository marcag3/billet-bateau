import { defineComponent, h, type Ref } from 'vue';
import AppTripUpsertModal from '../../components/organisms/AppTripUpsertModal.vue';
import { useProgramTrips } from '../../composables/useProgramTrips';

/** The dialog of a trip in a page that gives it the trips of `program-1`. */
export const tripDialog = (dialog?: Ref) =>
    defineComponent({
        setup() {
            const { trips, isReady } = useProgramTrips('program-1');

            return () =>
                h(AppTripUpsertModal, {
                    ref: dialog,
                    routeName: 'trips',
                    trips: trips.value,
                    areTripsReady: isReady.value,
                });
        },
    });
