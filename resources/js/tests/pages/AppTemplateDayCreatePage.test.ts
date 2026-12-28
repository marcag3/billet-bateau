import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
// Before the page: its model asks for the context while it is imported.
import { powerSyncContext } from '../mocks/powersync-context';
import AppTemplateDayCreatePage from '../../pages/AppTemplateDayCreatePage.vue';
import fr from '../../utilities/locales/fr';
import { button } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, push: vi.fn() }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' } }),
    useRouter: () => ({ push: mocks.push }),
}));

enableAutoUnmount(afterEach);

it('asks for a name at the field, then creates the template day and opens it', async () => {
    const templateDays = localCollection([]);
    // The model keeps the context that it gets first.
    Object.assign(mocks.context, {
        activeProgramIdRef: ref('program-1'),
        collections: { template_days: shallowRef(templateDays) },
    });
    mountPage(AppTemplateDayCreatePage);
    const name = document.querySelector<HTMLInputElement>(`input[aria-label="${fr.templateDaysList.name}"]`)!;
    const type = (value: string) => {
        name.value = value;
        name.dispatchEvent(new Event('input'));
    };

    type('   ');
    button(fr.templateDaysList.create).click();

    await vi.waitFor(() => expect(document.activeElement).toBe(name));
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(name.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Le nom est obligatoire.');
    expect(templateDays.size).toBe(0);

    type(' Semaine ');
    button(fr.templateDaysList.create).click();

    await vi.waitFor(() => expect(mocks.push).toHaveBeenCalled());
    const [created] = templateDays.toArray as unknown as Record<string, unknown>[];
    expect(created).toMatchObject({ program_id: 'program-1', name: 'Semaine' });
    expect(mocks.push).toHaveBeenCalledWith(expect.objectContaining({ params: { programId: 'program-1', templateDayId: created!.id } }));
});
