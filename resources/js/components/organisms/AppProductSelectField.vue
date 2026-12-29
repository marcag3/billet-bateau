<template>
    <AppSingleSelect
        :model-value="modelValue"
        :options="optionItems"
        :missing-label="t('programsControl.productNotFound')"
        :label="label"
        :disable="disable"
        filterable
        clearable
        v-bind="$attrs"
        @update:model-value="emit('update:modelValue', $event)"
    />
</template>

<script setup lang="ts">
import { computed, toRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useProgramProducts } from "../../composables/useProgramProducts";
import AppSingleSelect from "../molecules/AppSingleSelect.vue";

const props = defineProps<{
    modelValue: string | null;
    programId: string;
    label: string;
    disable?: boolean;
}>();

const emit = defineEmits<{
    (e: "update:modelValue", value: string | null): void;
}>();

const { t } = useI18n();

const programIdRef = toRef(props, "programId");
const { data: products } = useProgramProducts(programIdRef);

const optionItems = computed(() =>
    products.value && products.value.map((product) => {
        const capacity = product.capacity;
        const capacityLabel =
            capacity != null && Number.isFinite(Number(capacity))
                ? t("seats.capacity", { cap: Number(capacity) })
                : t("productsList.capacityUnknown");

        const name = String(product.name ?? "").trim();
        return {
            label:
                name.length > 0
                    ? `${name} · ${capacityLabel}`
                    : `${t("productsList.untitled")} · ${capacityLabel}`,
            value: String(product.id),
        };
    }),
);

/** Every form that has this field needs a product: without the one that is gone, it asks for another before it saves. */
watch(
    () => [props.modelValue, optionItems.value] as const,
    ([selected, options]) => {
        const selectedId = selected == null ? "" : String(selected).trim();
        // Before the options are loaded, the choice is not gone.
        if (selectedId.length === 0 || options === null) {
            return;
        }
        const exists = options.some((opt) => String(opt.value) === selectedId);
        if (!exists) {
            emit("update:modelValue", null);
        }
    },
    { immediate: true },
);
</script>
