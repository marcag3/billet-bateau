import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { useForm } from 'vee-validate';
import { afterEach, expect, it, vi } from 'vitest';
import { defineComponent, shallowRef } from 'vue';
import { useSavedValues, type SavedRow } from '../../composables/useSavedValues';

enableAutoUnmount(afterEach);

type Values = { name: string; notes: string | null; tags: string[] };

const row = (values: Partial<Values>, id = 'one'): SavedRow<Values> => ({
    id,
    values: { name: 'Rabaska', notes: null, tags: ['a', 'b'], ...values },
});

function fillForm() {
    const saved = shallowRef<SavedRow<Values> | null>(row({}));
    const isLocked = vi.fn(() => false);
    const onReset = vi.fn();
    const Form = defineComponent({
        setup(_props, { expose }) {
            const form = useForm<Values>({
                initialValues: { name: '', notes: '', tags: [] },
                validationSchema: {
                    name: (value: unknown) => (value ? true : 'required'),
                    notes: (value: unknown) => (String(value ?? '').length <= 4 ? true : 'too long'),
                },
            });
            form.defineField('name');
            form.defineField('notes');
            form.defineField('tags');
            const { hasChanges } = useSavedValues(form, () => saved.value, { asSaved: { tags: (tags) => [...tags].sort() }, isLocked, onReset });
            expose({ form, hasChanges });

            return () => null;
        },
    });
    const page = mount(Form).vm as unknown as { form: ReturnType<typeof useForm<Values>>; hasChanges: boolean };
    const { form } = page;
    const sync = async (next: SavedRow<Values> | null): Promise<void> => {
        saved.value = next;
        await flushPromises();
    };

    return { form, saved, sync, isLocked, onReset, hasChanges: () => page.hasChanges };
}

it('replaces only the fields that nobody changed', async () => {
    const { form, sync } = fillForm();
    form.setFieldValue('name', '');
    await sync(row({ name: 'Canot', notes: 'Neuf' }));

    expect(form.values).toMatchObject({ name: '', notes: 'Neuf' });
    expect(form.meta.value.dirty).toBe(true);
});

it('keeps what is typed while the row is missing for a moment', async () => {
    const { form, sync, onReset } = fillForm();
    form.setFieldValue('name', 'Canot');
    await sync(null);
    await sync(row({ notes: 'Neuf' }));

    expect(form.values).toMatchObject({ name: 'Canot', notes: 'Neuf' });
    expect(onReset).toHaveBeenCalledOnce();
});

it('replaces everything for another row, or once the row takes no more changes', async () => {
    const { form, sync, isLocked, onReset } = fillForm();
    form.setFieldValue('name', 'Canot');
    await sync(row({ name: 'Voilier' }, 'two'));
    expect(form.values.name).toBe('Voilier');
    expect(onReset).toHaveBeenCalledTimes(2);

    form.setFieldValue('name', 'Canot');
    isLocked.mockReturnValue(true);
    await sync(row({ name: 'Voilier' }, 'two'));
    expect(form.values.name).toBe('Voilier');
});

it('has no change left once the row holds the same values, in another order or without spaces', async () => {
    const { form, sync } = fillForm();
    form.setValues({ name: ' Canot ', tags: ['c', 'a'] });
    await sync(row({ name: 'Canot', tags: ['a', 'c'] }));

    expect(form.values).toMatchObject({ name: 'Canot', tags: ['a', 'c'] });
    expect(form.meta.value.dirty).toBe(false);
});

it.each([{ isUndone: true }, { isUndone: false }])(
    'keeps what is typed only if the save fails: undone in the row $isUndone',
    async ({ isUndone }) => {
        const { form, sync } = fillForm();
        form.setFieldValue('name', 'Canot');
        await form.handleSubmit(async () => {
            await sync(row({ name: 'Canot' }));
            if (isUndone) {
                await sync(row({}));
            }
        })();
        await flushPromises();

        expect(form.values.name).toBe('Canot');
        expect(form.meta.value.dirty).toBe(isUndone);
    },
);

it('has changes only while saving would change the row', async () => {
    const { form, sync, hasChanges } = fillForm();
    expect(hasChanges()).toBe(false);

    form.setFieldValue('tags', ['b']);
    expect(hasChanges()).toBe(true);
    form.setFieldValue('tags', ['b', 'a']);
    form.setFieldValue('notes', '');
    expect(hasChanges()).toBe(false);

    form.setFieldValue('name', 'Canot');
    await sync(row({ notes: 'Neuf' }));
    expect(hasChanges()).toBe(true);
    await sync(row({ name: 'Canot', notes: 'Neuf' }));
    expect(hasChanges()).toBe(false);
});

it('leaves the errors of a refused form', async () => {
    const { form } = fillForm();
    await flushPromises();
    form.setFieldValue('name', '');
    // Saved alike, so nothing to keep.
    form.setFieldValue('tags', ['b', 'a']);
    await form.handleSubmit(() => {})();
    await flushPromises();

    expect(form.errors.value.name).toBe('required');
});

it('leaves the errors of the fields that a sync does not change', async () => {
    const { form, sync } = fillForm();
    await flushPromises();
    form.setFieldValue('name', '');
    form.setFieldTouched('name', true);
    form.setFieldValue('notes', 'Neuve');
    await form.handleSubmit(() => {})();
    expect(form.errors.value).toEqual({ name: 'required', notes: 'too long' });

    // Another device changes the tags, then the name.
    await sync(row({ tags: ['c'] }));
    expect(form.values).toMatchObject({ name: '', tags: ['c'] });
    expect(form.errors.value).toEqual({ name: 'required', notes: 'too long' });
    expect(form.isFieldTouched('name')).toBe(true);
    await sync(row({ name: 'Canot', tags: ['c'] }));
    expect(form.errors.value).toEqual({ name: 'required', notes: 'too long' });

    // It is corrected, then another boat opens.
    form.setFieldValue('name', 'Canot');
    await vi.waitFor(() => expect(form.errors.value).toEqual({ notes: 'too long' }));
    await sync(row({ name: '' }, 'two'));
    expect(form.errors.value).toEqual({});
});

it('drops the error of a value that a sync replaces', async () => {
    const { form, sync } = fillForm();
    await sync(row({ name: '' }));
    await form.handleSubmit(() => {})();
    expect(form.errors.value).toEqual({ name: 'required' });

    await sync(row({ name: 'Canot' }));
    expect(form.values.name).toBe('Canot');
    expect(form.errors.value).toEqual({});
});

it.each([
    { what: 'a save that succeeded', saves: true, isTouched: false },
    { what: 'a save that changed none of its fields', saves: true, typed: 'Rabaska', isTouched: false },
    { what: 'a sync that comes from elsewhere', saves: false, isTouched: true },
])('is touched after $what: $isTouched', async ({ saves, typed = 'Canot', isTouched }) => {
    const { form, sync } = fillForm();
    form.setFieldValue('name', typed);
    form.setFieldTouched('name', true);
    form.setFieldTouched('notes', true);
    if (saves) {
        await form.handleSubmit(() => sync(row({ name: typed })))();
        await flushPromises();
    } else {
        await sync(row({ tags: ['c'] }));
    }

    expect([form.isFieldTouched('name'), form.isFieldTouched('notes')]).toEqual([isTouched, isTouched]);
});

it('stays touched after a save that the device undoes while another one changes a field', async () => {
    const { form, sync } = fillForm();
    form.setFieldValue('name', 'Canot');
    await form.handleSubmit(async () => {
        await sync(row({ name: 'Canot' }));
        await sync(row({ tags: ['c'] }));
    })();
    await flushPromises();

    expect(form.values).toMatchObject({ name: 'Canot', tags: ['c'] });
    expect(form.isFieldTouched('name')).toBe(true);
});

it('still shows why a save was refused when a sync arrives during the validation', async () => {
    const { form, sync, saved } = fillForm();
    await sync(row({ name: '' }));
    const saving = form.handleSubmit(() => {})();
    saved.value = row({ name: '', tags: ['c'] });
    await saving;
    await flushPromises();

    expect(form.values.tags).toEqual(['c']);
    expect(form.errors.value).toEqual({ name: 'required' });
    expect(form.isFieldTouched('name')).toBe(true);
});
