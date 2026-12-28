<template>
    <div class="app-polyline-trace-field">
        <div v-if="label.length > 0" class="text-body2 mb-1">
            {{ label }}
        </div>
        <!-- Not on the map itself: Leaflet adds classes to it, which a change of this one would erase. -->
        <div :class="disable && 'opacity-65 pointer-events-none'">
            <div
                ref="mapContainerRef"
                class="w-full min-h-[75vh] rounded overflow-hidden border border-black/12"
                data-testid="polyline-trace-map"
                role="group"
                tabindex="0"
                :aria-label="label || undefined"
                :aria-invalid="hasError || undefined"
                :aria-describedby="hasError ? errorId : undefined"
            />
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
    </div>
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

const { t } = useI18n();
const { resolveUserCoordinates } = useUserGeolocation();

const mapContainerRef = ref<HTMLElement | null>(null);
const mapRef = ref<LeafletMap | null>(null);
const routeLayersRef = ref<Layer[]>([]);

/** [lng, lat] pairs — GeoJSON order */
const coordinatesRef = ref<[number, number][]>([]);

const errorId = useId();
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
    }).addTo(map);
    routeLayersRef.value.push(startMarker);
    const finishMarker = leafletMarker(latLngs[latLngs.length - 1], {
        icon: endpointDivIcon('finish'),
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
    const parsed = parseLineStringGeoJson(raw);
    if (!parsed) {
        coordinatesRef.value = [];
        redrawRoute();
        return;
    }
    coordinatesRef.value = parsed.coordinates.map(([lng, lat]) => [lng, lat]);
    redrawRoute(true);
}

function onMapClick(e: LeafletMouseEvent): void {
    if (props.disable) {
        return;
    }
    const { lng, lat } = e.latlng;
    coordinatesRef.value = [...coordinatesRef.value, [lng, lat]];
    redrawRoute();
    emitFromCoordinates();
}

function onUndo(): void {
    if (props.disable || coordinatesRef.value.length === 0) {
        return;
    }
    coordinatesRef.value = coordinatesRef.value.slice(0, -1);
    redrawRoute();
    emitFromCoordinates();
}

function onClear(): void {
    if (props.disable || coordinatesRef.value.length === 0) {
        return;
    }
    coordinatesRef.value = [];
    redrawRoute();
    emitFromCoordinates();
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

    leafletTileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
    }).addTo(map);

    map.on('click', onMapClick);
    mapRef.value = map;
    applyExternalModelValue(props.modelValue);
    setMapInteractionDisabled(props.disable);
    void nextTick(() => {
        map.invalidateSize();
    });

    void resolveUserCoordinates().then((coords) => {
        const currentMap = mapRef.value;
        if (!currentMap || !coords) {
            return;
        }
        if (coordinatesRef.value.length > 0) {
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