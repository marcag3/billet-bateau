<template>
    <!-- Its margins keep it from making its line taller: a small block would cut the text. -->
    <q-icon :name="TRIP_DISPLAY_STATUS.cancelled.icon" size="1.2em" class="mr-0.5 -my-1 align-middle" />
</template>

<script setup lang="ts">
import { TRIP_DISPLAY_STATUS } from '../../utilities/trip-display-status';

/** In front of the text of a cancelled trip, so that a cut text keeps it. The name of the trip says it in words. */
</script>
