import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import type { SetupContext } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import { createI18n } from 'vue-i18n';
import AppImageCropDialog from '../../components/molecules/AppImageCropDialog.vue';
import AppProgramForm from '../../components/molecules/AppProgramForm.vue';
import AppTimezoneSelect from '../../components/molecules/AppTimezoneSelect.vue';
import { createEmptyProgramEditFormValues } from '../../models/programs/programs.validation';
import { quasarOptions } from '../../quasar.options';
import { uploadImageViaPresignedPut } from '../../utilities/image-uploader';
import fr from '../../utilities/locales/fr';
import { button, settleDialogs } from '../mocks/dialogs';
import { hasChanges } from '../mocks/form-changes';
import { powerSyncContext } from '../mocks/powersync-context';

vi.mock('../../powersync/app-powersync.runtime', () => ({
    getAppPowerSyncContext: () => powerSyncContext({ collections: { programs: shallowRef(null) } }),
}));
vi.mock('../../composables/useServerOutOfReach', () => ({ useServerOutOfReach: () => ref(false) }));
vi.mock('../../utilities/image-uploader', () => ({ uploadImageViaPresignedPut: vi.fn() }));

enableAutoUnmount(afterEach);

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

const TOO_LONG = '255 caractères au maximum : raccourcissez cette question.';
const TOO_MANY = '20 questions au maximum : retirez celle-ci.';
const ADD_STOPPED = '20 questions au maximum : retirez-en une pour en ajouter une autre.';

const questions = (count: number): string[] => Array.from({ length: count }, (_, index) => `Question no ${index + 1} ?`);

async function mountForm(
    savedQuestions: string[] | null = null,
    savedDescription = '',
    savedTimezone = 'America/Toronto',
    stubs: Record<string, object> = {},
) {
    const submitFn = vi.fn().mockResolvedValue('program-1');
    const wrapper = mount(AppProgramForm, {
        attachTo: document.body,
        props: {
            submitFn,
            ...(savedQuestions === null
                ? { mode: 'create' as const }
                : {
                      mode: 'edit' as const,
                      programId: 'program-1',
                      seed: {
                          ...createEmptyProgramEditFormValues(),
                          name: 'Avant',
                          slug: 'avant',
                          description: savedDescription,
                          timezone: savedTimezone,
                          startDate: '2026-06-01',
                          endDate: '2026-09-01',
                      },
                      bookingQuestionSeed: savedQuestions,
                  }),
        },
        global: { stubs, plugins: [[Quasar, quasarOptions], createI18n({ legacy: false, locale: 'fr', messages: { fr } })] },
    });
    await flushPromises();

    return { wrapper, submitFn };
}

const nameInput = (wrapper: VueWrapper) => wrapper.findAll<HTMLInputElement>('input')[0]!;
const descriptionInput = (wrapper: VueWrapper) =>
    wrapper.get<HTMLTextAreaElement>(`textarea[aria-label="${fr.programsCreate.description}"]`);
const questionInputs = (wrapper: VueWrapper) =>
    wrapper.findAll<HTMLInputElement>('input').filter((input) => /^Question \d+$/.test(input.attributes('aria-label') ?? ''));
const addButton = (wrapper: VueWrapper) =>
    wrapper.findAll('button').find((button) => button.text().includes(fr.programsCreate.addBookingQuestion))!;

/** Waits for the answer of the form: its validation starts 5 ms after the submit. */
async function submit(wrapper: VueWrapper): Promise<void> {
    await wrapper.get('form').trigger('submit');
    await settleDialogs();
}

async function chooseTextFile(wrapper: VueWrapper): Promise<void> {
    wrapper.findComponent({ name: 'QFile' }).vm.$emit('rejected', []);
    await flushPromises();
    expect(wrapper.text()).toContain(fr.imageUploadField.invalidType);
}

describe('the limits of the booking questions of a program', () => {
    it('are announced before any question is typed', async () => {
        const { wrapper } = await mountForm();

        expect(wrapper.text()).toContain('Au plus 20 questions, de 255 caractères chacune.');
    });

    it('refuse a question that is too long, next to it, and move the focus there', async () => {
        const { wrapper, submitFn } = await mountForm();
        await nameInput(wrapper).setValue('Quai');
        await addButton(wrapper).trigger('click');
        const [first, second] = questionInputs(wrapper);
        await first!.setValue('Repas ?');
        await second!.setValue('é'.repeat(256));
        await submit(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        expect(second!.element.closest('.q-field')?.textContent).toContain(TOO_LONG);
        expect(first!.element.closest('.q-field')?.textContent).not.toContain(TOO_LONG);
        expect(document.activeElement).toBe(second!.element);

        await second!.setValue(` ${'🚤'.repeat(255)} `);
        await submit(wrapper);
        expect(submitFn).toHaveBeenCalledWith(expect.objectContaining({ bookingQuestions: ['Repas ?', '🚤'.repeat(255)] }));
    });

    it('stop the button that adds a question at 20, and say why', async () => {
        const { wrapper } = await mountForm(questions(19));
        const button = addButton(wrapper);
        expect(button.attributes('aria-disabled')).toBeUndefined();
        expect(wrapper.text()).not.toContain(ADD_STOPPED);

        await button.trigger('click');
        expect(button.attributes('aria-disabled')).toBe('true');
        expect(document.getElementById(button.attributes('aria-describedby')!)?.textContent).toContain(ADD_STOPPED);

        await button.trigger('click');
        expect(questionInputs(wrapper)).toHaveLength(20);
    });

    it('let a program already over them save its other fields', async () => {
        const saved = [...questions(21), 'a'.repeat(300)];
        const { wrapper, submitFn } = await mountForm(saved);
        await nameInput(wrapper).setValue('Après');
        await submit(wrapper);

        expect(wrapper.text()).not.toContain(TOO_MANY);
        expect(submitFn).toHaveBeenCalledWith(
            expect.objectContaining({ values: expect.objectContaining({ name: 'Après' }), bookingQuestions: saved }),
        );
    });

    it('apply to a program already over them once its questions change, without the empty rows and the repeats', async () => {
        const { wrapper, submitFn } = await mountForm(questions(22));
        const inputs = questionInputs(wrapper);
        await inputs[0]!.setValue('Autre ?');
        await submit(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        const refused = questionInputs(wrapper).filter((input) => input.element.closest('.q-field')?.textContent?.includes(TOO_MANY));
        expect(refused.map((input) => input.element.value)).toEqual(['Question no 21 ?', 'Question no 22 ?']);

        await inputs[1]!.setValue('  ');
        await inputs[2]!.setValue('Autre ?');
        await submit(wrapper);
        expect(submitFn).toHaveBeenCalledOnce();
    });
});

describe('the limit of the description of a program', () => {
    const TOO_LONG_DESCRIPTION = 'Trop long : 1000 caractères au maximum.';

    it('refuses a longer one next to it, and moves the focus there', async () => {
        const { wrapper, submitFn } = await mountForm([]);
        const description = descriptionInput(wrapper);
        await description.setValue('é'.repeat(1001));
        await submit(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        expect(description.element.closest('.q-field')?.textContent).toContain(TOO_LONG_DESCRIPTION);
        expect(document.activeElement).toBe(description.element);

        await description.setValue(` ${'é'.repeat(1000)} `);
        await submit(wrapper);
        expect(submitFn).toHaveBeenCalledOnce();
    });

    it('lets a program already over it save its other fields, until its description changes', async () => {
        const saved = 'é'.repeat(1200);
        const { wrapper, submitFn } = await mountForm([], saved);
        await nameInput(wrapper).setValue('Après');
        await submit(wrapper);

        expect(submitFn).toHaveBeenCalledWith(
            expect.objectContaining({ values: expect.objectContaining({ name: 'Après', description: saved }) }),
        );

        await descriptionInput(wrapper).setValue(`${saved}!`);
        await submit(wrapper);
        expect(submitFn).toHaveBeenCalledOnce();
        expect(wrapper.text()).toContain(TOO_LONG_DESCRIPTION);
    });
});

describe('the time zone of a program', () => {
    it('stays as it is, and shown, when it is not in the list, while the other fields are saved', async () => {
        const { wrapper, submitFn } = await mountForm([], '', 'America/Montreal');
        expect(wrapper.getComponent(AppTimezoneSelect).text()).toContain('Montreal · heure de l’Est (UTC−');

        await nameInput(wrapper).setValue('Après');
        await submit(wrapper);
        expect(submitFn).toHaveBeenCalledWith(
            expect.objectContaining({ values: expect.objectContaining({ name: 'Après', timezone: 'America/Montreal' }) }),
        );
    });
});

describe('the limits of the address and of the slug of a program', () => {
    const TOO_LONG_CITY = 'Trop long : 120 caractères au maximum.';
    const input = (wrapper: VueWrapper, label: string) => wrapper.get<HTMLInputElement>(`input[aria-label="${label}"]`);
    const panel = (wrapper: VueWrapper) => wrapper.get('.q-expansion-item [role="button"][aria-expanded]');
    const isPanelOpen = (wrapper: VueWrapper) => panel(wrapper).attributes('aria-expanded') === 'true';

    beforeEach(() => {
        // Quasar cancels the animation of the panel at its end. Unlike a browser, happy-dom reports it as an error.
        const { animate } = Element.prototype;
        vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, ...options) {
            const animation = animate.apply(this, options);
            animation.finished.catch(() => undefined);
            return animation;
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each([
        ['new', null],
        ['saved', []],
    ])('open the panel on a field of the address that is too long, and move the focus there: %s program', async (_case, saved) => {
        const { wrapper, submitFn } = await mountForm(saved);
        await nameInput(wrapper).setValue('Quai');
        const city = input(wrapper, fr.programsCreate.city);
        await city.setValue('é'.repeat(121));
        expect(isPanelOpen(wrapper)).toBe(false);
        await submit(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        expect(isPanelOpen(wrapper)).toBe(true);
        expect(city.isVisible()).toBe(true);
        expect(city.element.closest('.q-field')?.textContent).toContain(TOO_LONG_CITY);
        expect(document.activeElement).toBe(city.element);

        await panel(wrapper).trigger('click');
        await settleDialogs();
        expect(isPanelOpen(wrapper)).toBe(false);

        await submit(wrapper);
        expect(isPanelOpen(wrapper)).toBe(true);
        expect(document.activeElement).toBe(city.element);

        await city.setValue(` ${'é'.repeat(120)} `);
        await submit(wrapper);
        expect(submitFn).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                values: expect.objectContaining({ address: expect.objectContaining({ city: 'é'.repeat(120) }) }),
            }),
        );
    });

    it('open the panel too when an image was refused at the same time, and move the focus to the first of the two', async () => {
        const { wrapper, submitFn } = await mountForm([]);
        const city = input(wrapper, fr.programsCreate.city);
        await city.setValue('é'.repeat(121));
        await chooseTextFile(wrapper);
        await submit(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        expect(isPanelOpen(wrapper)).toBe(true);
        expect(city.element.closest('.q-field')?.textContent).toContain(TOO_LONG_CITY);
        expect(document.activeElement).toBe(city.element);
    });

    it('keep their errors when another device changes another field, unless it corrects them', async () => {
        const { wrapper } = await mountForm([]);
        const errors = () => wrapper.findAll('.q-field--error [role="alert"]').map((error) => error.text());
        const syncSeed = async (changed: object) => {
            await wrapper.setProps({ seed: { ...wrapper.props('seed')!, ...changed } });
            await settleDialogs();
        };
        await input(wrapper, fr.programsCreate.city).setValue('é'.repeat(121));
        await wrapper.findAll('input[type="date"]')[1]!.setValue('2026-05-01');
        await submit(wrapper);
        const refused = errors();
        expect(refused).toEqual([expect.any(String), TOO_LONG_CITY]);

        await syncSeed({ name: 'Après' });
        expect(nameInput(wrapper).element.value).toBe('Après');
        expect(errors()).toEqual(refused);

        // The end of the program, typed here, is no longer before its start.
        await syncSeed({ startDate: '2026-04-01' });
        expect(errors()).toEqual([TOO_LONG_CITY]);
    });

    it('count the slug as it is saved, and leave the panel closed', async () => {
        const { wrapper, submitFn } = await mountForm([]);
        const slug = input(wrapper, fr.programsList.slug);
        await slug.setValue('ß'.repeat(128));
        await submit(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        expect(slug.element.closest('.q-field')?.textContent).toContain('Trop long : 255 caractères au maximum.');
        expect(document.activeElement).toBe(slug.element);
        expect(isPanelOpen(wrapper)).toBe(false);

        await slug.setValue(`${'É'.repeat(255)} !`);
        await submit(wrapper);
        expect(submitFn).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ values: expect.objectContaining({ slug: 'e'.repeat(255) }) }),
        );
    });
});

describe('the image of a program', () => {
    const image = (wrapper: VueWrapper) => wrapper.get<HTMLElement>(`[role="button"][aria-label="${fr.programsCreate.image}"]`);

    /** With the focus where the person sends the form from. */
    async function submitFromName(wrapper: VueWrapper): Promise<void> {
        nameInput(wrapper).element.focus();
        await submit(wrapper);
    }

    it('takes the focus when the server refuses it during the submit', async () => {
        vi.mocked(uploadImageViaPresignedPut).mockRejectedValueOnce(new Error('413'));
        const { wrapper, submitFn } = await mountForm([]);
        wrapper.findComponent(AppImageCropDialog).vm.$emit('apply', new File(['x'], 'photo.jpg', { type: 'image/jpeg' }));
        await submitFromName(wrapper);

        expect(submitFn).toHaveBeenCalledOnce();
        expect(wrapper.text()).toContain(fr.imageUploadField.uploadFailed);
        expect(document.activeElement).toBe(image(wrapper).element);
    });

    it('leaves the focus to a field before it that is to correct too', async () => {
        const { wrapper, submitFn } = await mountForm([]);
        await chooseTextFile(wrapper);
        await nameInput(wrapper).setValue('');
        await submit(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        expect(image(wrapper).attributes('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(nameInput(wrapper).element);
    });

    it.each([
        ['new', null],
        ['saved', []],
    ])('stops the form when it was refused before, until the person removes it: %s program', async (_case, saved) => {
        const { wrapper, submitFn } = await mountForm(saved);
        await nameInput(wrapper).setValue('Quai');
        await chooseTextFile(wrapper);
        await submitFromName(wrapper);

        expect(submitFn).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(image(wrapper).element);

        button(fr.imageUploadField.removeRefused).click();
        await submitFromName(wrapper);
        expect(submitFn).toHaveBeenCalledOnce();
        expect(wrapper.text()).not.toContain(fr.imageUploadField.invalidType);
    });
});

it.each([{ mode: 'a new program', saved: null }, { mode: 'a saved one', saved: ['Repas ?'] }])(
    'has something to lose with a question alone, in $mode',
    async ({ saved }) => {
        const { wrapper } = await mountForm(saved);
        expect(hasChanges(wrapper)).toBe(false);

        const input = questionInputs(wrapper)[0]!;
        const first = input.element.value;
        await input.setValue('Allergies ?');
        expect(hasChanges(wrapper)).toBe(true);

        await input.setValue(first);
        expect(hasChanges(wrapper)).toBe(false);
    },
);

it('has something to lose with an image alone', async () => {
    const field = { template: '<div />', setup: (_props: object, { expose }: SetupContext) => expose({ hasPendingSelection: true }) };
    const { wrapper } = await mountForm(null, '', 'America/Toronto', { AppImageUploadField: field });

    expect(hasChanges(wrapper)).toBe(true);
});
