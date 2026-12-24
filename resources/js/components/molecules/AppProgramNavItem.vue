<template>
    <li>
        <q-item
            v-ripple
            clickable
            :to="to"
            :exact="exact"
            active-class="app-nav-item--active"
            :aria-current="isExactActive ? 'page' : undefined"
        >
            <q-item-section avatar>
                <q-icon :name="icon" />
            </q-item-section>
            <q-item-section>{{ label }}</q-item-section>
        </q-item>
    </li>
</template>

<script setup lang="ts">
import { useLink, type RouteLocationRaw } from 'vue-router';

/** A page in the side menu of a program. */
const props = defineProps<{
    icon: string;
    label: string;
    to: RouteLocationRaw;
    exact?: boolean;
}>();

const { isExactActive } = useLink(props);
</script>
