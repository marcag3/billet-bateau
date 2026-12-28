<template>
    <q-dialog v-model="isOpen" role="alertdialog" aria-labelledby="on-water-title" aria-describedby="on-water-message"
        :no-backdrop-dismiss="!isShown" @show="isShown = true" @hide="onHide">
        <q-card class="q-dialog-plugin">
            <q-card-section>
                <h2 id="on-water-title" class="text-h6 m-0">
                    {{ hasConflict ? t('programsControl.onWaterTitle') : t('programsControl.onWaterClearedTitle') }}
                </h2>
            </q-card-section>

            <q-card-section class="q-pt-none">
                <div id="on-water-message" class="column no-wrap gap-4 wrap-break-word">
                    <p v-if="hasConflict" class="m-0!">{{ t('programsControl.onWaterHint') }}</p>
                    <!-- A voyage that came back stays in place, so that a second tap does not land on the next one. -->
                    <div v-for="voyage in listedVoyages" :key="voyage.id">
                        <div class="text-weight-medium">
                            {{ voyage.isOnWater ? `${voyage.names} · ${voyage.sinceLabel}` : voyage.names }}
                        </div>
                        <div>{{ voyage.tripLabel }}</div>
                        <q-btn v-if="voyage.isOnWater" outline no-caps color="primary" class="mt-1 min-h-11!"
                            :label="t('programsControl.arriveConfirmButton')"
                            :aria-label="`${t('programsControl.arriveConfirmButton')}, ${voyage.names} · ${voyage.sinceLabel}`"
                            :loading="arrivingVoyageId === voyage.id" @click="confirmArrival(voyage)" />
                        <div v-else :id="clearedId(voyage.id)" class="mt-1 min-h-11 flex items-center" tabindex="-1">
                            {{ t('programsControl.onWaterCleared') }}
                        </div>
                    </div>
                </div>
            </q-card-section>

            <q-card-actions align="right" class="gap-y-2">
                <q-btn v-close-popup flat no-caps color="primary" class="min-h-11!" data-autofocus
                    :label="t('programsControl.onWaterBack')" />
                <q-btn unelevated no-caps color="primary" class="min-h-11!"
                    :label="hasConflict ? t('programsControl.departAnyway') : t('programsControl.confirmDepart')"
                    :disable="arrivingVoyageId !== null" @click="onDepart" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { useControlVoyageAdminOps } from '../../composables/useControlVoyageAdminOps';
import type { OnWaterVoyage } from '../../composables/useOnWaterVoyages';

export type DepartureToConfirm = {
    tripId: string;
    /** Null when the trip has no voyage yet. */
    voyageId: string | null;
    boatIds: string[];
    guideIds: string[];
};

type Conflict = Pick<OnWaterVoyage, 'id' | 'sinceLabel' | 'tripLabel'> & { names: string };

/**
 * Asks before a departure whose boats or guides are on the water with another trip. It never blocks one. A page shows
 * it once these voyages are loaded, and nothing departs before: the question could be skipped.
 */
const props = defineProps<{ voyagesOnWater: OnWaterVoyage[] }>();

const { t } = useI18n();
const { confirm } = useConfirmDialog();
const { markArrival } = useControlVoyageAdminOps();

const isOpen = ref(false);
/** False while the dialog opens: the second tap of a double tap could land on « Partir quand même », or outside. */
const isShown = ref(false);
const departure = ref<DepartureToConfirm | null>(null);
const seenConflicts = ref<Conflict[]>([]);
const arrivingVoyageId = ref<string | null>(null);
let answer: (canDepart: boolean) => void = () => {};

const conflicts = computed((): Conflict[] => {
    const input = departure.value;
    if (input === null) {
        return [];
    }
    return props.voyagesOnWater
        .filter(({ id, tripId }) => (input.voyageId === null ? tripId !== input.tripId : id !== input.voyageId))
        .map(({ id, sinceLabel, tripLabel, boats, guides }) => ({
            id,
            sinceLabel,
            tripLabel,
            names: [
                ...boats.filter((boat) => input.boatIds.includes(boat.id)),
                ...guides.filter((guide) => input.guideIds.includes(guide.id)),
            ]
                .map(({ name }) => name)
                .join(', '),
        }))
        .filter(({ names }) => names.length > 0);
});

const hasConflict = computed(() => conflicts.value.length > 0);

const listedVoyages = computed(() =>
    seenConflicts.value.map((seen) => ({
        ...seen,
        isOnWater: conflicts.value.some(({ id }) => id === seen.id),
    })),
);

watch(
    conflicts,
    (current) => {
        seenConflicts.value = [
            ...seenConflicts.value.map((seen) => current.find(({ id }) => id === seen.id) ?? seen),
            ...current.filter(({ id }) => !seenConflicts.value.some((seen) => seen.id === id)),
        ];
    },
    { flush: 'sync' },
);

function clearedId(voyageId: string): string {
    return `on-water-cleared-${voyageId}`;
}

/** Resolves with whether to depart: at once when nothing chosen is on the water with another trip. */
function confirmDeparture(input: DepartureToConfirm): Promise<boolean> {
    answer(false);
    seenConflicts.value = [];
    departure.value = input;
    if (!hasConflict.value) {
        departure.value = null;
        return Promise.resolve(true);
    }
    isOpen.value = true;
    return new Promise((resolve) => {
        answer = resolve;
    });
}

function onDepart(): void {
    if (isShown.value) {
        answer(true);
        isOpen.value = false;
    }
}

function onHide(): void {
    answer(false);
    isShown.value = false;
    departure.value = null;
}

function confirmArrival(voyage: Conflict): void {
    confirm({
        title: t('programsControl.arriveConfirmTitle'),
        message: [voyage.names, voyage.tripLabel, t('programsControl.arriveConfirmMessage')],
        okLabel: t('programsControl.arriveConfirmButton'),
        cancelLabel: t('programsControl.notArrived'),
        isDestructive: false,
        onOk: () => arrive(voyage.id),
    });
}

async function arrive(voyageId: string): Promise<void> {
    if (arrivingVoyageId.value !== null) {
        return;
    }
    arrivingVoyageId.value = voyageId;
    const isArrived = await markArrival(voyageId);
    arrivingVoyageId.value = null;
    if (isArrived) {
        // Its button is gone, and the focus with it.
        await nextTick();
        document.getElementById(clearedId(voyageId))?.focus();
    }
}

// Its page is left, or its rows load again.
onScopeDispose(() => answer(false));

defineExpose({ confirmDeparture });
</script>
