import { mount } from '@vue/test-utils';
import { Quasar, QSelect } from 'quasar';
import { beforeEach, expect, it } from 'vitest';
import type { Component } from 'vue';
import AppCountrySelect from '../../components/molecules/AppCountrySelect.vue';
import AppMapSelect from '../../components/molecules/AppMapSelect.vue';
import AppTimezoneSelect from '../../components/molecules/AppTimezoneSelect.vue';
import { quasarOptions } from '../../quasar.options';
import { i18n, setLocale } from '../../utilities/i18n';

beforeEach(() => setLocale('fr'));

const products = [
    { value: 'p1', label: 'Croisière du Vieux-Port' },
    { value: 'p2', label: 'Rabaska' },
];

/** What the menu lists once this is typed. */
async function found(select: Component, props: object, typed: string): Promise<unknown[]> {
    const field = mount(select, { props, global: { plugins: [[Quasar, quasarOptions], i18n] } }).findComponent(QSelect);
    field.vm.$emit('filter', typed, (update: () => void) => update());
    await field.vm.$nextTick();
    return (field.props('options') as { value: unknown }[]).map(({ value }) => value);
}

it.each([
    ['a country', AppCountrySelect, { modelValue: '', label: 'Pays' }, ['etats-unis', 'États-Unis', '\u202Aetats-unis\u202C'], ['US', 'UM', 'VI']],
    ['a time zone', AppTimezoneSelect, { modelValue: '', label: 'Fuseau' }, ['bogota', 'Bogotá', 'america/bogota'], ['America/Bogota']],
    ['a product', AppMapSelect, { modelValue: null, options: products, filterable: true }, ['croisiere', 'Croisière'], ['p1']],
])('finds %s with or without accents', async (_name, select, props, texts, values) => {
    for (const typed of texts) {
        expect(await found(select, props, typed), typed).toEqual(values);
    }
    expect((await found(select, props, '  ')).length).toBeGreaterThan(1);
});
