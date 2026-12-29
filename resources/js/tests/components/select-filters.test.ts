import { type ComponentMountingOptions, flushPromises, mount } from '@vue/test-utils';
import { Quasar, QSelect } from 'quasar';
import { beforeEach, expect, it } from 'vitest';
import type { Component } from 'vue';
import AppCountrySelect from '../../components/molecules/AppCountrySelect.vue';
import AppSingleSelect from '../../components/molecules/AppSingleSelect.vue';
import AppProgramTimezoneNotice from '../../components/molecules/AppProgramTimezoneNotice.vue';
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
    ['the time zone of Montréal', AppTimezoneSelect, { modelValue: '', label: 'Fuseau' }, ['Montréal', 'montreal', 'Québec', 'QUEBEC'], ['America/Toronto']],
    ['a time zone by its offset', AppTimezoneSelect, { modelValue: '', label: 'Fuseau' }, ['utc-9:30', 'UTC−9:30'], ['Pacific/Marquesas']],
    ['a product', AppSingleSelect, { modelValue: null, options: products, filterable: true }, ['croisiere', 'Croisière'], ['p1']],
])('finds %s with or without accents', async (_name, select, props, texts, values) => {
    for (const typed of texts) {
        expect(await found(select, props, typed), typed).toEqual(values);
    }
    expect((await found(select, props, '  ')).length).toBeGreaterThan(1);
});

it('names the time zones in the language of the app, and follows it', async () => {
    const global: ComponentMountingOptions<object>['global'] = { plugins: [[Quasar, quasarOptions], i18n] };
    const field = mount(AppTimezoneSelect, { props: { modelValue: 'America/Toronto', label: 'Fuseau' }, global });
    const notice = mount(AppProgramTimezoneNotice, { props: { timezone: 'Europe/Paris' }, global });
    expect(field.text()).toContain('Montréal, Québec, Ottawa · heure de l’Est (UTC−');
    expect(notice.text()).toContain('(Paris · heure de l’Europe centrale)');

    await setLocale('en');
    await flushPromises();
    expect(field.text()).toContain('Montréal, Québec, Ottawa · Eastern Time (GMT-');
    expect(notice.text()).toContain('(Paris · Central European Time)');
});
