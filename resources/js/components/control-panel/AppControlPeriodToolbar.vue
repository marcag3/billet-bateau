<template>
    <div>
        <div role="group" :aria-label="t('programsAttendance.period')" class="row gap-2 q-mb-md">
            <q-btn
                v-for="option in shortcutOptions"
                :key="option.value"
                no-caps
                color="primary"
                class="min-h-11!"
                :outline="option.value !== shortcut"
                :unelevated="option.value === shortcut"
                :icon="option.value === shortcut ? 'check' : undefined"
                :aria-pressed="option.value === shortcut ? 'true' : 'false'"
                :label="option.label"
                @click="onShortcutClick(option.value)"
            />
        </div>

        <div class="row gap-2">
            <q-input
                v-model="draft.startYmd"
                type="date"
                :dense="$q.screen.gt.xs"
                outlined
                stack-label
                class="max-sm:flex-1"
                :label="t('programsAttendance.from')"
                :error="errors.startYmd != null"
                :error-message="errors.startYmd"
                @update:model-value="onDateInput"
            />
            <q-input
                v-model="draft.endYmd"
                type="date"
                :dense="$q.screen.gt.xs"
                outlined
                stack-label
                class="max-sm:flex-1"
                :label="t('programsAttendance.to')"
                :error="errors.endYmd != null"
                :error-message="errors.endYmd"
                @update:model-value="onDateInput"
            />
        </div>

        <p v-if="shownPeriod != null" class="q-mt-sm q-mb-md">{{ shownPeriod }}</p>
    </div>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
    isCompleteDateRange,
    isCompleteDateYmd,
    type AttendanceShortcut,
    type DateRange,
} from '../../utilities/attendance-period-route';
import { formatYmd } from '../../utilities/program-timezone-datetime';

const props = defineProps<{ range: DateRange; shortcut: AttendanceShortcut | null }>();

const emit = defineEmits<{
    'choose-shortcut': [shortcut: AttendanceShortcut];
    'choose-range': [range: DateRange];
}>();

const { t, locale } = useI18n();

const shortcutOptions = computed((): { value: AttendanceShortcut; label: string }[] => [
    { value: 'today', label: t('programsControl.today') },
    { value: 'last7days', label: t('programsAttendance.last7Days') },
    { value: 'program', label: t('programsAttendance.wholeProgram') },
]);

/** What the fields hold. Until it makes a period, the page keeps the last one. */
const draft = reactive<DateRange>({ startYmd: '', endYmd: '' });

function resetDraft(): void {
    Object.assign(draft, props.range);
}

watch([() => props.range.startYmd, () => props.range.endYmd], resetDraft, { immediate: true });

function incompleteDateError(name: keyof DateRange): string | undefined {
    return draft[name] === props.range[name] || isCompleteDateYmd(draft[name])
        ? undefined
        : t('programsAttendance.incompleteDate');
}

const errors = computed(() => {
    const startYmd = incompleteDateError('startYmd');
    const isReversed = startYmd == null && draft.endYmd < draft.startYmd;

    return {
        startYmd,
        endYmd:
            incompleteDateError('endYmd') ??
            (isReversed ? t('programsAttendance.endBeforeStart') : undefined),
    };
});

/** The steps of typing a date can leave a period that nobody chose, so it is named. */
const shownPeriod = computed((): string | null => {
    if (errors.value.startYmd == null && errors.value.endYmd == null) {
        return null;
    }
    const format = (ymd: string) => formatYmd(ymd, String(locale.value), { dateStyle: 'medium' });

    return t('programsAttendance.stillShowing', {
        start: format(props.range.startYmd),
        end: format(props.range.endYmd),
    });
});

function onDateInput(): void {
    if (isCompleteDateRange(draft)) {
        emit('choose-range', { ...draft });
    }
}

function onShortcutClick(shortcut: AttendanceShortcut): void {
    resetDraft();
    emit('choose-shortcut', shortcut);
}
</script>
