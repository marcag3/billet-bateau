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
import { computed, toRef } from "vue";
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
</script>
