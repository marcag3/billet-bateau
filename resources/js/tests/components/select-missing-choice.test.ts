import { toTypedSchema } from '@vee-validate/zod';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { QInput, Quasar } from 'quasar';
import { useForm } from 'vee-validate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { z } from 'zod';
import AppMultiSelect from '../../components/molecules/AppMultiSelect.vue';
import AppSingleSelect from '../../components/molecules/AppSingleSelect.vue';
import AppForm from '../../components/ui/AppForm.vue';
import AppSubmitButton from '../../components/ui/AppSubmitButton.vue';
import { failedLists } from '../../powersync/failed-lists';
import { quasarOptions } from '../../quasar.options';
import { i18n, setLocale } from '../../utilities/i18n';
import fr from '../../utilities/locales/fr';
import { createQuasarFieldBinder } from '../../validation/quasar-vee-fields';
import { button, settleDialogs } from '../mocks/dialogs';

const routes = [{ value: 'loop', label: 'Boucle' }];
const save = vi.fn<(values: object) => void>();
/** The props of the field, which a sync may change. */
const field = ref<Record<string, unknown>>({});
type Choice = string | string[] | null;

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.useFakeTimers();
    setLocale('fr');
    save.mockReset();
    failedLists.value = new Set();
});
afterEach(() => {
    vi.useRealTimers();
});

function openForm(props: object, values: { route: Choice; name: string } = { route: 'gone', name: 'Rabaska' }): void {
    field.value = { options: routes, missingLabel: 'Parcours introuvable', ...props };
    mount(
        defineComponent({
            components: { AppForm, AppSelect: Array.isArray(values.route) ? AppMultiSelect : AppSingleSelect, AppSubmitButton, QInput },
            setup() {
                const { defineField, handleSubmit } = useForm({
                    validationSchema: toTypedSchema(z.object({ route: z.any(), name: z.string().min(1, 'Nom obligatoire') })),
                    initialValues: values,
                });
                const quasarField = createQuasarFieldBinder(defineField);
                const [route, routeProps] = quasarField('route');
                const [name, nameProps] = quasarField('name');

                return { field, route, routeProps, name, nameProps, submit: handleSubmit((sent) => save(sent)) };
            },
            template: `
                <AppForm @submit="submit">
                    <AppSelect v-model="route" v-bind="{ ...routeProps, ...field }" label="Parcours" clearable />
                    <q-input v-model="name" v-bind="nameProps" label="Nom" />
                    <AppSubmitButton label="Enregistrer" />
                </AppForm>`,
        }),
        { attachTo: document.body, global: { plugins: [[Quasar, quasarOptions], i18n] } },
    );
}

const control = () => document.querySelector<HTMLElement>('[role=combobox]')!;
const messages = () => [...document.querySelectorAll('.q-field [role="alert"]')].map((message) => message.textContent);

async function send(): Promise<void> {
    button('Enregistrer').click();
    await settleDialogs();
}

it('refuses a row that is gone, with the other errors of the form, until another choice or none', async () => {
    openForm({}, { route: 'gone', name: '' });
    await send();
    expect(messages()).toEqual([fr.common.choiceGone, 'Nom obligatoire']);
    expect(document.activeElement).toBe(control());
    expect(save).not.toHaveBeenCalled();

    const name = document.querySelector<HTMLInputElement>('[aria-label="Nom"]')!;
    name.value = 'Rabaska';
    name.dispatchEvent(new Event('input'));
    await send();
    expect(messages()).toEqual([fr.common.choiceGone]);
    expect(save).not.toHaveBeenCalled();

    document.querySelector<HTMLElement>('.q-field__focusable-action')!.click();
    await settleDialogs();
    expect(messages()).toEqual([]);
    await send();
    expect(save).toHaveBeenCalledExactlyOnceWith({ route: null, name: 'Rabaska' });
});

it('forgets the error once the row is back', async () => {
    openForm({});
    await send();
    expect(messages()).toEqual([fr.common.choiceGone]);

    field.value = { ...field.value, options: [...routes, { value: 'gone', label: 'Rive' }] };
    await settleDialogs();
    expect(messages()).toEqual([]);
});

describe.each([
    { select: 'AppSingleSelect', chosen: (id: string): Choice => id, empty: ['', null] as Choice[] },
    { select: 'AppMultiSelect', chosen: (id: string): Choice => ['loop', id], empty: [[]] as Choice[] },
])('$select', ({ chosen, empty }) => {
    it.each([
        { state: 'loads', props: { options: null } },
        { state: 'failed', props: { options: null }, failed: ['water_routes'] },
        { state: 'is disabled', props: { disable: true } },
        { state: 'has choices written in the code', props: { options: undefined, fixedOptions: routes } },
        { state: 'leaves the missing rows to its form', props: { allowsMissing: true } },
        ...empty.map((route) => ({ state: `is empty: ${JSON.stringify(route)}`, props: {}, route })),
        { state: 'has its row', props: {}, route: chosen('loop') },
    ])('accepts the choice of a field that $state', async ({ props, failed = [], route = chosen('gone') }: {
        props: object;
        failed?: string[];
        route?: Choice;
    }) => {
        failedLists.value = new Set(failed) as typeof failedLists.value;
        openForm(props, { route, name: 'Rabaska' });
        await send();
        expect(messages()).toEqual([]);
        expect(save).toHaveBeenCalledExactlyOnceWith({ route, name: 'Rabaska' });
    });
});

it('refuses the rows that are gone among several choices, until they are removed', async () => {
    openForm({}, { route: ['loop', 'gone'], name: 'Rabaska' });
    await send();
    expect(messages()).toEqual([fr.common.choicesGone]);
    expect(document.activeElement).toBe(control());
    expect(save).not.toHaveBeenCalled();

    document.querySelectorAll<HTMLElement>('.q-chip__icon--remove')[1]!.click();
    await settleDialogs();
    expect(messages()).toEqual([]);
    await send();
    expect(save).toHaveBeenCalledExactlyOnceWith({ route: ['loop'], name: 'Rabaska' });
});

it('keeps the rules that its form gives it', async () => {
    openForm({ rules: [(value: string | null) => value !== null || 'Parcours obligatoire'] }, { route: null, name: 'Rabaska' });
    await send();
    expect(messages()).toEqual(['Parcours obligatoire']);
    expect(save).not.toHaveBeenCalled();
});

it.each([
    { place: 'outside of a form', isInForm: false, props: { options: routes, missingLabel: 'Parcours introuvable' } },
    { place: 'in a form, for choices written in the code', isInForm: true, props: { fixedOptions: routes } },
    { place: 'in a form that decides about the missing rows', isInForm: true, props: { options: routes, missingLabel: '', allowsMissing: true } },
])('keeps no room for an error that never comes: $place', ({ isInForm, props }) => {
    const select = () => h(AppSingleSelect, { modelValue: 'gone', label: 'Parcours', ...props } as never);
    const wrapper = mount(() => (isInForm ? h(AppForm, { hasChanges: 'not-asked', onSubmit: () => {} }, select) : select()), {
        global: { plugins: [[Quasar, quasarOptions], i18n] },
    });

    expect(wrapper.find('.q-field--with-bottom').exists()).toBe(false);
});

it('offers a retired row only where it is chosen, and says that it is retired', async () => {
    openForm(
        { options: [...routes, { value: 'old', label: 'Vieux canal', isRetired: true }, { value: 'older', label: 'Écluse', isRetired: true }] },
        { route: ['old'], name: 'Rabaska' },
    );
    control().click();
    await settleDialogs();

    const offered = () => [...document.querySelectorAll('[role=option]')].map((option) => option.textContent?.trim());
    expect(offered()).toEqual(['Boucle', 'Vieux canal (hors service)']);
    expect(document.querySelector('.q-chip')?.textContent).toContain('Vieux canal (hors service)');

    await send();
    expect(save).toHaveBeenCalledExactlyOnceWith({ route: ['old'], name: 'Rabaska' });
});
