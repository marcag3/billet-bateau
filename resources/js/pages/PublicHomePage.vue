<template>
    <q-page class="p-4">

        <h1 class="text-h3 mb-2 text-weight-bold">{{ t('common.welcome') }}</h1>
        <p class="text-body1 text-grey-9">{{ t('publicHome.description') }}</p>


        <div v-if="isLoading" class="row justify-center p-4">
            <q-spinner color="primary" size="48px" />
        </div>

        <AppAlertBanner v-else-if="errorMessage" variant="error">
            {{ errorMessage }}
            <template #action>
                <q-btn flat no-caps class="min-h-11!" :label="t('publicCustomerBookings.retry')" @click="load" />
            </template>
        </AppAlertBanner>

        <div v-else>
            <p v-if="items.length === 0" class="text-body1 text-center">
                {{ t('publicHome.noPrograms') }}
            </p>
            <div v-else class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                <div v-for="program in items" :key="program.id">
                    <q-card class="transition-transform duration-[180ms] hover:-translate-y-[3px]">
                        <q-img :src="programBannerUrlFromUrl(program.image_url)" :alt="program.name" :ratio="16 / 9">

                        </q-img>
                        <q-card-section class="!static wrap-anywhere">
                            <div class="text-h6">{{ program.name }}</div>
                            <p v-if="program.description" class="text-subtitle2">
                                {{ program.description }}
                            </p>
                            <div v-if="addressDisplayLines(program).length"
                                class="row no-wrap items-start text-body2 text-grey-9 gap-2">
                                <q-icon name="place" size="sm" class="pt-1" />
                                <div>
                                    <div v-for="(line, i) in addressDisplayLines(
                                        program,
                                    )" :key="`addr-${String(program.id)}-${i}`">
                                        {{ line }}
                                    </div>
                                </div>
                            </div>

                            <q-btn color="primary" unelevated :ripple="false" class="program-link"
                                :label="t('publicHome.viewProgram')"
                                :aria-label="`${t('publicHome.viewProgram')}: ${program.name}`"
                                :to="{ name: 'public.program', params: { identifier: program.path_segment } }" />
                        </q-card-section>
                    </q-card>
                </div>
            </div>
        </div>
    </q-page>
</template>

<script setup lang="ts">
import { onMounted, ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import AppAlertBanner from '../components/ui/AppAlertBanner.vue';
import { usePublicPageTitle } from '../composables/usePublicPageTitle';
import { useSentence } from '../composables/useSentence';
import { fetchPublicJson } from '../services/publicApi';
import { describeError } from '../utilities/describe-error';
import { programBannerUrlFromUrl } from '../utilities/program-banner-url';

type PublicProgramCard = {
    id?: string | number;
    name?: string;
    description?: string;
    path_segment?: string;
    image_url?: string;
    theme_color?: string;
    line_1?: string | null;
    line_2?: string | null;
    city?: string | null;
    postal_code?: string | null;
    country?: string | null;
};

const { t } = useI18n();
usePublicPageTitle(() => null);

const isLoading = ref(true);
const errorMessage = useSentence();
const raw = ref<unknown>(null);

const items = computed((): PublicProgramCard[] => {
    if (!raw.value || typeof raw.value !== 'object') {
        return [];
    }
    const d = (raw.value as { data?: unknown }).data;
    return Array.isArray(d) ? (d as PublicProgramCard[]) : [];
});

function addressDisplayLines(p: PublicProgramCard): string[] {
    const lines: string[] = [];
    const l1 = p.line_1 != null ? String(p.line_1).trim() : "";
    const l2 = p.line_2 != null ? String(p.line_2).trim() : "";
    if (l1.length > 0) {
        lines.push(l1);
    }
    if (l2.length > 0) {
        lines.push(l2);
    }
    const city = p.city != null ? String(p.city).trim() : "";
    const pc = p.postal_code != null ? String(p.postal_code).trim() : "";
    const cityLine = [city, pc].filter((x) => x.length > 0).join(", ");
    if (cityLine.length > 0) {
        lines.push(cityLine);
    }
    const country = p.country != null ? String(p.country).trim() : "";
    if (country.length > 0) {
        lines.push(country);
    }

    return lines;
}

function load(): void {
    isLoading.value = true;
    errorMessage.value = '';
    fetchPublicJson('/api/public/programs')
        .then((j) => {
            raw.value = j;
        })
        .catch((error: unknown) => {
            errorMessage.value = () => describeError(error, t('publicHome.loadError'));
        })
        .finally(() => {
            isLoading.value = false;
        });
}

onMounted(load);
</script>

<style scoped>
/* The link of the button covers the whole card: nothing between them may be positioned, and Quasar positions both the section and the button. */
.program-link {
    position: static;
}

.program-link::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 4px;
}

/* The outline goes around the card instead. */
.program-link:focus-visible {
    outline: none !important;
}

.program-link:focus-visible::after {
    outline: 2px solid var(--q-primary);
    outline-offset: 2px;
}

.program-link :deep(.q-focus-helper) {
    display: none;
}
</style>
