<template>
    <q-list tag="ul">
        <li v-for="option in options" :key="option.value">
            <q-item
                clickable
                :active="option.value === current"
                active-class="font-semibold"
                :aria-current="option.value === current ? 'true' : undefined"
                @click="emit('select', option.value)"
            >
                <q-item-section avatar>
                    <q-icon :name="option.icon" />
                </q-item-section>
                <q-item-section>{{ option.label }}</q-item-section>
                <q-item-section v-if="option.value === current" side>
                    <q-icon name="check" color="primary" />
                </q-item-section>
            </q-item>
        </li>
    </q-list>
</template>

<script setup lang="ts">
import type {
    ProgramWorkspaceContext,
    ProgramWorkspaceContextOption,
} from "../../utilities/program-workspace-context";

defineProps<{
    options: ProgramWorkspaceContextOption[];
    current: ProgramWorkspaceContext | null;
}>();

const emit = defineEmits<{
    select: [context: ProgramWorkspaceContext];
}>();
</script>
