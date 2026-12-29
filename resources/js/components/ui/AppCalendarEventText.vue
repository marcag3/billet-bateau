<template>
    <span class="w-full min-w-0 text-left wrap-anywhere" :class="lines === 1 ? 'overflow-hidden max-h-[1lh]' : 'line-clamp-(--lines)'"
        :style="{ '--lines': lines, fontSize: fontSizeToFitTime([time], keepsIcon ? ICON_WIDTH_EM : 0) }">
        <!-- In a box of its own, the time never breaks, and the « … » of a cut comes after it.
             Not on a single line, where it would take the place of the icon, or of the end of the time in Safari. -->
        <span class="inline-block whitespace-nowrap">{{ time }}</span><slot name="after-time" /> · {{ rest }}
    </span>
</template>

<script setup lang="ts">
import { fontSizeToFitTime } from "../../utilities/day-calendar-event-layout";

/** The text of an event in a calendar of one day. Its time always shows whole, then its icon if there is room, then the rest. */
const { keepsIcon = false } = defineProps<{
    time: string;
    rest: string;
    /** That fit in the block. */
    lines: number;
    /** For an icon that asks staff to act: the text shrinks to leave it room beside the time. */
    keepsIcon?: boolean;
}>();

const ICON_WIDTH_EM = 1.5;
</script>
