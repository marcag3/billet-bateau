<template>
    <!-- Its margins keep it from making its line taller: a small block would cut the text. -->
    <q-icon :name="TRIP_DISPLAY_STATUS.cancelled.icon" size="min(1.2em, 1lh)" class="-my-1 ml-px align-middle" />
</template>

<script setup lang="ts">
import { TRIP_DISPLAY_STATUS } from '../../utilities/trip-display-status';

/** Of a cancelled trip. In a block of a calendar, it follows the time. The name of the trip says it in words. */
</script>
