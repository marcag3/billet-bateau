import { enableAutoUnmount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppBoatEditPage from '../../pages/AppBoatEditPage.vue';
import AppBoatsPage from '../../pages/AppBoatsPage.vue';
import AppGuidesPage from '../../pages/AppGuidesPage.vue';
import fr from '../../utilities/locales/fr';
import { button, question, settleDialogs } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1', boatId: 'one' }, query: {} }),
    useRouter: () => ({ push: vi.fn() }),
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00.000Z') });
});
afterEach(() => {
    vi.useRealTimers();
});

const NOW = '2026-07-01T12:00:00.000Z';
const { putBack, title: retiredTitle } = fr.retirement;

async function open(page: object, table: 'boats' | 'guides', retiredAt: string | null) {
    const rows = localCollection([
        { id: 'one', program_id: 'program-1', name: 'Alouette', capacity: 10, retired_at: retiredAt },
        { id: 'two', program_id: 'program-1', name: 'Bernache', capacity: 10, retired_at: null },
    ]);
    mocks.context = { activeProgramIdRef: ref('program-1'), collections: { [table]: shallowRef(rows) } };
    const wrapper = mountPage(page, { stubs: { RouterLink: RouterLinkStub } });
    await flushPromises();

    return { rows, wrapper };
}

const named = (action: string) => document.querySelector<HTMLElement>(`[aria-label^="${action}"][aria-label$="Alouette"]`)!;
const retiredSection = () =>
    [...document.querySelectorAll('section')].find((section) => section.querySelector('h2')?.textContent?.trim() === retiredTitle);

describe.each([
    { page: AppBoatsPage, table: 'boats' as const, texts: fr.boatsList },
    { page: AppGuidesPage, table: 'guides' as const, texts: fr.guidesList },
])('the list of $table', ({ page, table, texts }) => {
    it('keeps the retired ones apart, and puts them back', async () => {
        const { rows, wrapper } = await open(page, table, NOW);
        expect(retiredSection()?.textContent).toContain('Alouette');
        expect(retiredSection()?.textContent).not.toContain('Bernache');
        expect(wrapper.text().match(/Alouette/g)).toHaveLength(1);

        named(putBack).click();
        await settleDialogs();

        expect(rows.get('one')).toMatchObject({ retired_at: null });
        expect(retiredSection()).toBeUndefined();
        expect(wrapper.text()).toContain('Alouette');
    });

    it('does not say that there is none when all of them are retired', async () => {
        const { rows, wrapper } = await open(page, table, NOW);
        rows.update('two', (row) => {
            row.retired_at = NOW;
        });
        await flushPromises();

        expect(wrapper.text()).toContain(texts.noneInService);
        expect(wrapper.text()).not.toContain(texts.empty);
    });
});

it.each([
    { page: AppGuidesPage, table: 'guides' as const, retire: () => named(fr.retirement.retire) },
    { page: AppBoatEditPage, table: 'boats' as const, retire: () => button(fr.retirement.retire) },
])('retires one of the $table after a question that says it can come back', async ({ page, table, retire }) => {
    const { rows } = await open(page, table, null);
    retire().click();
    await settleDialogs();
    expect(question()?.textContent).toContain(fr.retirement.confirmMessage.replace('{name}', 'Alouette'));
    expect(rows.get('one')).toMatchObject({ retired_at: null });

    question()!.querySelectorAll<HTMLElement>('button')[1]!.click();
    await settleDialogs();

    expect(rows.get('one')).toMatchObject({ name: 'Alouette', retired_at: expect.stringMatching(/^2026-07-01T12:00/) });
});

it('puts a boat back from its page, and keeps the focus on the button', async () => {
    const { rows } = await open(AppBoatEditPage, 'boats', NOW);
    expect(document.body.textContent).toContain('Alouette (hors service)');
    button(putBack).focus();
    button(putBack).click();
    await settleDialogs();

    expect(rows.get('one')).toMatchObject({ retired_at: null });
    expect(document.activeElement).toBe(button(fr.retirement.retire));
    expect(document.body.textContent).not.toContain('(hors service)');
});
