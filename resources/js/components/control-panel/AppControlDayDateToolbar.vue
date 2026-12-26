<template>
    <div class="row items-center gap-2 mb-4">
        <div class="col-auto row items-center gap-1">
            <q-btn
                flat
                round
                class="min-h-11! min-w-11!"
                icon="chevron_left"
                :aria-label="t('programsControl.prevDay')"
                :disable="showAllDates"
                @click="emit('prev-day')"
            />
            <q-btn
                flat
                no-caps
                class="min-h-11!"
                :label="t('programsControl.today')"
                :disable="showAllDates"
                @click="emit('go-today')"
            />
            <q-btn
                flat
                round
                class="min-h-11! min-w-11!"
                icon="chevron_right"
                :aria-label="t('programsControl.nextDay')"
                :disable="showAllDates"
                @click="emit('next-day')"
            />
        </div>

        <div class="col-auto">
            <q-btn
                outline
                no-caps
                class="min-h-11!"
                icon="event"
                :label="dateLabel"
                :disable="showAllDates"
                @click="dateDialogOpen = true"
            />
            <q-dialog v-model="dateDialogOpen" :aria-label="t('common.chooseDate')">
                <q-card>
                    <q-card-section>
                        <q-date
                            v-model="qDateModel"
                            mask="YYYY-MM-DD"
                        />
                    </q-card-section>
                </q-card>
            </q-dialog>
        </div>

        <div class="col-auto">
            <q-toggle
                v-model="showAllDates"
                dense
                class="min-h-11"
                :label="t('programsControlAdmin.showAllDates')"
            />
        </div>

        <q-space />

        <slot name="trailing" />
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { normalizeCalendarYmd } from '../../utilities/control-panel-day-board';
import { formatYmd } from '../../utilities/program-timezone-datetime';

const selectedDateYmd = defineModel<string>('selectedDateYmd', { required: true });
const showAllDates = defineModel<boolean>('showAllDates', { default: false });

const emit = defineEmits<{
    'prev-day': [];
    'next-day': [];
    'go-today': [];
}>();

const { t, locale } = useI18n();
const dateDialogOpen = ref(false);

const dateLabel = computed((): string => {
    if (showAllDates.value) {
        return t('programsControlAdmin.allDates');
    }
    const ymd = selectedDateYmd.value.trim();
    if (ymd.length === 0) {
        return t('programsControl.today');
    }
    return formatYmd(ymd, String(locale.value), { dateStyle: 'full' });
});

const qDateModel = computed<string | null>({
    get(): string | null {
        return selectedDateYmd.value.trim() === '' ? null : selectedDateYmd.value.trim();
    },
    set(value: string | null): void {
        const ymd = normalizeCalendarYmd(value);
        if (ymd == null) {
            return;
        }
        selectedDateYmd.value = ymd;
        dateDialogOpen.value = false;
    },
});
</script>
