<template>
    <q-btn v-if="customer === null" flat no-caps icon="login" :label="t('publicCustomerMenu.signIn')"
        :to="{ name: 'public.customer.login' }" />
    <q-btn v-else flat round icon="account_circle" :aria-label="t('publicCustomerMenu.account')">
        <q-menu>
            <q-item>
                <q-item-section>
                    <q-item-label>{{ customer.name }}</q-item-label>
                    <q-item-label caption>{{ customer.email }}</q-item-label>
                </q-item-section>
            </q-item>
            <q-separator />
            <q-list tag="ul">
                <li>
                    <q-item v-close-popup clickable :to="{ name: 'public.customer.bookings' }">
                        <q-item-section>{{ t('publicCustomerMenu.bookings') }}</q-item-section>
                    </q-item>
                </li>
                <li>
                    <q-item v-close-popup clickable @click="onSignOut">
                        <q-item-section>{{ t('publicCustomerMenu.signOut') }}</q-item-section>
                    </q-item>
                </li>
            </q-list>
        </q-menu>
    </q-btn>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCustomerSession } from '../composables/useCustomerSession';
import { useNotifyErrorFromCatch } from '../composables/useNotifyErrorFromCatch';

const { t } = useI18n();
const { notifyError } = useNotifyErrorFromCatch();
const { customer, load, signOut } = useCustomerSession();

onMounted(() => void load());

async function onSignOut(): Promise<void> {
    try {
        await signOut();
    } catch (error) {
        notifyError(error, t('publicCustomerMenu.signOutFailed'));
    }
}
</script>
