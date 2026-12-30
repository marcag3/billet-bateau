<template>
    <section class="app-polyline-trace-field">
        <div v-if="label.length > 0" class="text-body2 mb-1" tabindex="-1" data-focus-anchor>
            {{ label }}
        </div>
        <!-- Not on the map itself: Leaflet adds classes to it, which a change of this one would erase. -->
        <!-- On `mousedown`, Leaflet gives the focus to the map, which may look like the keyboard: this comes after it. -->
        <div
            class="relative"
            :class="disable && 'opacity-65 pointer-events-none'"
            @mousedown="isMarkShown = false"
        >
            <div
                ref="mapContainerRef"
                class="w-full min-h-[75vh] rounded overflow-hidden border border-black/12"
                data-testid="polyline-trace-map"
                role="application"
                tabindex="0"
                :aria-label="label || undefined"
                :aria-invalid="hasError || undefined"
                :aria-describedby="hasError ? `${errorId} ${keysId}` : keysId"
                @focus="isMarkShown = mapContainerRef?.matches(':focus-visible') ?? false"
                @blur="isMarkShown = false"
                @keydown.self="onMapKeydown"
            />
            <div
                v-show="isMarkShown"
                class="absolute inset-0 z-500 pointer-events-none"
                data-testid="polyline-trace-center"
            >
                <svg
                    class="absolute top-1/2 left-1/2 -translate-1/2"
                    width="48"
                    height="48"
                    viewBox="0 0 48 48"
                    aria-hidden="true"
                >
                    <path d="M24 2V46M2 24H46" stroke="white" stroke-width="6" />
                    <path d="M24 4V44M4 24H44" stroke="black" stroke-width="2" />
                </svg>
                <div :id="keysId" class="absolute top-2 left-14 right-2 w-fit rounded bg-white px-2 py-1 text-caption">
                    {{ t('waterRoutesList.traceKeys') }}
                </div>
            </div>
        </div>
        <div class="row gap-2 mt-2">
            <q-btn
                outline
                dense
                color="primary"
                type="button"
                :disable="disable || !canUndo"
                :label="t('waterRoutesList.traceUndo')"
                data-testid="polyline-trace-undo"
                @click="onUndo"
            />
            <q-btn
                outline
                dense
                color="negative"
                type="button"
                :disable="disable || !canClear"
                :label="t('waterRoutesList.traceClear')"
                data-testid="polyline-trace-clear"
                @click="onClear"
            />
        </div>
        <div role="status" class="sr-only">{{ announcement }}</div>
        <div
            v-if="hasError"
            :id="errorId"
            class="text-negative text-caption mt-1"
            data-testid="polyline-trace-error"
        >
            {{ errorMessage }}
        </div>
        <div v-else-if="hint.length > 0" class="text-caption text-grey-9 mt-1">
            {{ hint }}
        </div>
    </section>
</template>

<script setup lang="ts">
import {
    computed,
    nextTick,
    onBeforeUnmount,
    onMounted,
    ref,
    useId,
    watch,
} from 'vue';
import { useI18n } from 'vue-i18n';
import type {
    DivIcon,
    LatLng,
    LatLngExpression,
    Layer,
    LeafletMouseEvent,
    Map as LeafletMap,
} from 'leaflet';
import {
    divIcon as leafletDivIcon,
    latLng as leafletLatLng,
    latLngBounds as leafletLatLngBounds,
    map as createLeafletMap,
    marker as leafletMarker,
    polyline as leafletPolyline,
    tileLayer as leafletTileLayer,
} from 'leaflet';
import {
    parseLineStringGeoJson,
    stringifyLineStringGeoJson,
    type LineStringGeoJson,
} from '../../utilities/geojson-line-string';
import { useUserGeolocation } from '../../composables/useUserGeolocation';

const props = withDefaults(
    defineProps<{
        modelValue: string;
        label?: string;
        hint?: string;
        disable?: boolean;
        error?: boolean;
        errorMessage?: string;
    }>(),
    {
        label: '',
        hint: '',
        disable: false,
        error: false,
        errorMessage: '',
    },
);

const emit = defineEmits<{
    (e: 'update:modelValue', value: string): void;
}>();

const { t, locale } = useI18n();
const { resolveUserCoordinates } = useUserGeolocation();

const mapContainerRef = ref<HTMLElement | null>(null);
const mapRef = ref<LeafletMap | null>(null);
const routeLayersRef = ref<Layer[]>([]);

/** [lng, lat] pairs — GeoJSON order */
const coordinatesRef = ref<[number, number][]>([]);

const errorId = useId();
const keysId = useId();
/** Someone uses the map with the keyboard, and sees where Enter adds a point. */
const isMarkShown = ref(false);
/** Someone moved the map or drew on it, or it shows a trace: it stays there. A zoom alone may be a wheel that scrolls. */
let isViewChosen = false;
/** How many points the last change left. */
const announcedCount = ref<number | null>(null);
const announcement = computed(() =>
    announcedCount.value === null ? '' : t('waterRoutesList.tracePoints', announcedCount.value),
);
const hasError = computed(() => props.error && props.errorMessage.length > 0);

const canUndo = computed(() => coordinatesRef.value.length > 0);
const canClear = computed(() => coordinatesRef.value.length > 0);

function removeRouteLayers(): void {
    const map = mapRef.value;
    if (!map) {
        return;
    }
    for (const layer of routeLayersRef.value) {
        map.removeLayer(layer);
    }
    routeLayersRef.value = [];
}

function lngLatPairsToLeafletLatLngs(pairs: [number, number][]): LatLngExpression[] {
    return pairs.map(([lng, lat]) => leafletLatLng(lat, lng));
}

const ENDPOINT_ICON_PX = 28;

function endpointDivIcon(kind: 'start' | 'finish'): DivIcon {
    const color = kind === 'start' ? '#2e7d32' : '#000000';
    const glyph = kind === 'start' ? 'play_circle' : 'flag';
    return leafletDivIcon({
        className: 'app-polyline-trace-field__endpoint-marker',
        html: `<span class="material-icons" style="font-size:${ENDPOINT_ICON_PX}px;color:${color};line-height:1;display:block;">${glyph}</span>`,
        iconSize: [ENDPOINT_ICON_PX, ENDPOINT_ICON_PX],
        iconAnchor: [ENDPOINT_ICON_PX / 2, ENDPOINT_ICON_PX / 2],
    });
}

function redrawRoute(shouldSyncViewport = false): void {
    const map = mapRef.value;
    if (!map) {
        return;
    }
    removeRouteLayers();
    const pairs = coordinatesRef.value;
    if (pairs.length === 0) {
        return;
    }
    const latLngs = lngLatPairsToLeafletLatLngs(pairs);
    if (pairs.length === 1) {
        const startMarker = leafletMarker(latLngs[0], {
            icon: endpointDivIcon('start'),
            keyboard: false,
        }).addTo(map);
        routeLayersRef.value.push(startMarker);
        if (shouldSyncViewport) {
            map.setView(latLngs[0], Math.max(map.getZoom(), 13));
        }
        return;
    }
    const poly = leafletPolyline(latLngs, {
        color: '#1976d2',
        weight: 4,
    }).addTo(map);
    routeLayersRef.value.push(poly);
    const startMarker = leafletMarker(latLngs[0], {
        icon: endpointDivIcon('start'),
        keyboard: false,
    }).addTo(map);
    routeLayersRef.value.push(startMarker);
    const finishMarker = leafletMarker(latLngs[latLngs.length - 1], {
        icon: endpointDivIcon('finish'),
        keyboard: false,
    }).addTo(map);
    routeLayersRef.value.push(finishMarker);
    if (shouldSyncViewport) {
        map.fitBounds(leafletLatLngBounds(latLngs), { padding: [24, 24], maxZoom: 16 });
    }
}

function emitFromCoordinates(): void {
    const pairs = coordinatesRef.value;
    if (pairs.length === 0) {
        emit('update:modelValue', '');
        return;
    }
    const geo: LineStringGeoJson = {
        type: 'LineString',
        coordinates: pairs,
    };
    emit('update:modelValue', stringifyLineStringGeoJson(geo));
}

function applyExternalModelValue(raw: string): void {
    announcedCount.value = null;
    const parsed = parseLineStringGeoJson(raw);
    if (!parsed) {
        coordinatesRef.value = [];
        redrawRoute();
        return;
    }
    isViewChosen = true;
    coordinatesRef.value = parsed.coordinates.map(([lng, lat]) => [lng, lat]);
    redrawRoute(true);
}

function drawByHand(pairs: [number, number][]): void {
    isViewChosen = true;
    coordinatesRef.value = pairs;
    redrawRoute();
    emitFromCoordinates();
    announcedCount.value = pairs.length;
}

function addPoint({ lng, lat }: LatLng): void {
    if (props.disable) {
        return;
    }
    drawByHand([...coordinatesRef.value, [lng, lat]]);
}

function onMapClick(e: LeafletMouseEvent): void {
    addPoint(e.latlng);
}

/** About 10 cm: a map that moved away and came back is not exactly where it was. */
const SAME_PLACE_DEGREES = 1e-6;

/** Enter adds a point where the mark is, and only shows the mark to someone who does not see it yet. */
function onMapKeydown(event: KeyboardEvent): void {
    const wasMarkShown = isMarkShown.value;
    isMarkShown.value = true;
    isViewChosen ||= event.key.startsWith('Arrow');
    const map = mapRef.value;
    if (!map || event.key !== 'Enter') {
        return;
    }
    event.preventDefault();
    if (event.repeat || !wasMarkShown) {
        return;
    }
    const center = map.getCenter();
    const last = coordinatesRef.value.at(-1);
    if (last === undefined || !center.equals(leafletLatLng(last[1], last[0]), SAME_PLACE_DEGREES)) {
        addPoint(center);
    }
}

function onUndo(): void {
    if (props.disable || coordinatesRef.value.length === 0) {
        return;
    }
    drawByHand(coordinatesRef.value.slice(0, -1));
}

function onClear(): void {
    if (props.disable || coordinatesRef.value.length === 0) {
        return;
    }
    drawByHand([]);
}

function setMapInteractionDisabled(disabled: boolean): void {
    const map = mapRef.value;
    if (!map) {
        return;
    }
    if (disabled) {
        map.dragging.disable();
        map.doubleClickZoom.disable();
        map.scrollWheelZoom.disable();
        map.boxZoom.disable();
        map.keyboard.disable();
        map.tap?.disable();
    } else {
        map.dragging.enable();
        map.doubleClickZoom.enable();
        map.scrollWheelZoom.enable();
        map.boxZoom.enable();
        map.keyboard.enable();
        map.tap?.enable();
    }
}

/** Leaflet names them in English, once. */
function nameZoomButtons(): void {
    for (const [selector, name] of [
        ['.leaflet-control-zoom-in', t('waterRoutesList.traceZoomIn')],
        ['.leaflet-control-zoom-out', t('waterRoutesList.traceZoomOut')],
    ]) {
        const button = mapContainerRef.value?.querySelector(selector);
        button?.setAttribute('title', name);
        button?.setAttribute('aria-label', name);
    }
}

function initMap(): void {
    const el = mapContainerRef.value;
    if (!el) {
        return;
    }
    const fallbackCenter = leafletLatLng(45.5017, -73.5673);
    const map = createLeafletMap(el, {
        zoomControl: true,
        attributionControl: true,
    }).setView(fallbackCenter, 12);
    nameZoomButtons();

    leafletTileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
    }).addTo(map);

    map.on('click', onMapClick);
    map.on('dragstart', () => (isViewChosen = true));
    mapRef.value = map;
    applyExternalModelValue(props.modelValue);
    setMapInteractionDisabled(props.disable);
    void nextTick(() => {
        map.invalidateSize();
    });

    void resolveUserCoordinates().then((coords) => {
        const currentMap = mapRef.value;
        if (!currentMap || !coords || isViewChosen) {
            return;
        }
        currentMap.setView(leafletLatLng(coords.lat, coords.lng), 13);
    });
}

function destroyMap(): void {
    const map = mapRef.value;
    if (!map) {
        return;
    }
    map.off('click', onMapClick);
    removeRouteLayers();
    map.remove();
    mapRef.value = null;
}

onMounted(() => {
    initMap();
});

onBeforeUnmount(() => {
    destroyMap();
});

watch(locale, nameZoomButtons);

watch(
    () => props.modelValue,
    (next) => {
        const parsedNext = parseLineStringGeoJson(next);
        const nextPairs =
            parsedNext?.coordinates.map(([lng, lat]) => [lng, lat] as [number, number]) ?? [];
        const current = coordinatesRef.value;
        if (nextPairs.length === current.length) {
            let same = true;
            for (let i = 0; i < nextPairs.length; i++) {
                const a = nextPairs[i];
                const b = current[i];
                if (a[0] !== b[0] || a[1] !== b[1]) {
                    same = false;
                    break;
                }
            }
            if (same) {
                return;
            }
        }
        applyExternalModelValue(next);
    },
);

watch(
    () => props.disable,
    (disabled) => {
        setMapInteractionDisabled(disabled);
    },
);
</script>