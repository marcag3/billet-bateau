<template>
    <div class="relative">
        <q-input
            v-model="name"
            v-bind="{ ...$attrs, ...comboboxAttributes, autocapitalize: 'words' }"
            outlined
            autocomplete="off"
            :label="label"
            :hint="t('programsControl.guestPhoneHint')"
            hide-hint
            @update:model-value="open"
            @blur="close"
            @keydown="onKeydown"
        />
        <!--
            In the form and not in a menu: it scrolls with the field, above the keyboard of a phone, and a tap on
            another field goes to that field. Its height leaves room for the field there. The focus stays in the text.
        -->
        <q-list
            v-if="isListOpen"
            :id="listId"
            ref="listRef"
            role="listbox"
            separator
            class="absolute top-15 inset-x-0 z-2 max-h-66 overflow-y-auto bg-white rounded-borders shadow-4"
            :aria-label="t('programsControl.guestSuggestions')"
            @mousedown.prevent
        >
            <q-item
                v-for="(guest, index) in suggestions"
                :id="optionId(index)"
                :key="guest.id"
                clickable
                role="option"
                tabindex="-1"
                class="min-h-11"
                :class="{ 'bg-blue-1 outline-2! -outline-offset-2! outline-(--q-primary)!': index === activeIndex }"
                :aria-selected="index === activeIndex"
                @click="choose(guest)"
            >
                <q-item-section class="wrap-anywhere">
                    <q-item-label>{{ guest.name }}</q-item-label>
                    <q-item-label caption>{{ contactOf(guest) }}</q-item-label>
                    <q-item-label v-if="guest.presence !== ''" caption>{{ guest.presence }}</q-item-label>
                </q-item-section>
            </q-item>
        </q-list>
    </div>
</template>

<script setup lang="ts">
import type { QList } from 'quasar';
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { GuestSuggestion } from '../../composables/useGuestSuggestions';

defineOptions({ inheritAttrs: false });

/** A free text field for the name of a guest, which suggests those that the program already knows. */
const props = defineProps<{
    label: string;
    suggestGuests: (searchText: string) => GuestSuggestion[];
}>();

const emit = defineEmits<{
    choose: [guest: GuestSuggestion];
}>();

const name = defineModel<string>({ required: true });

const { t } = useI18n();
const listId = useId();
const listRef = useTemplateRef<QList>('listRef');

/** Only typing opens the list, so it stays closed when a choice fills the field. */
const isOpen = ref(false);
const activeIndex = ref(-1);

const suggestions = computed(() => (isOpen.value ? props.suggestGuests(name.value) : []));
const isListOpen = computed(() => suggestions.value.length > 0);

const optionId = (index: number): string => `${listId}-${index}`;
const contactOf = ({ email, phone }: GuestSuggestion): string => [email, phone].filter(Boolean).join(' · ');

const comboboxAttributes = computed(() => ({
    role: 'combobox',
    'aria-autocomplete': 'list' as const,
    'aria-expanded': isListOpen.value,
    'aria-controls': isListOpen.value ? listId : undefined,
    'aria-activedescendant': activeIndex.value >= 0 ? optionId(activeIndex.value) : undefined,
}));

function open(): void {
    isOpen.value = true;
    activeIndex.value = -1;
}

function close(): void {
    isOpen.value = false;
    activeIndex.value = -1;
}

function choose(guest: GuestSuggestion): void {
    close();
    emit('choose', guest);
}

/** From the text (-1) through the guests, and back to the text. */
function move(step: 1 | -1): void {
    const stops = suggestions.value.length + 1;
    activeIndex.value = ((activeIndex.value + 1 + step + stops) % stops) - 1;
}

function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing) {
        return;
    }
    if (event.key === 'ArrowDown' && !isOpen.value) {
        open();
    }
    if (!isListOpen.value) {
        return;
    }

    const active = suggestions.value[activeIndex.value];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' && active !== undefined) {
        event.preventDefault();
        choose(active);
    } else if (event.key === 'Escape') {
        // Kept from the dialog, which would close.
        event.stopPropagation();
        close();
    }
}

watch([suggestions, activeIndex], async () => {
    await nextTick();
    const list = listRef.value?.$el as HTMLElement | undefined;
    (list?.children[activeIndex.value] ?? list)?.scrollIntoView({ block: 'nearest' });
});
</script>
