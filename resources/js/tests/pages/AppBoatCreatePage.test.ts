import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import AppBoatCreatePage from '../../pages/AppBoatCreatePage.vue';
import fr from '../../utilities/locales/fr';
import { button } from '../mocks/dialogs';
import { localCollection } from '../mocks/local-collection';
import { mountPage } from '../mocks/mount-page';
import { powerSyncContext } from '../mocks/powersync-context';

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));

vi.mock('../../powersync/app-powersync.runtime', () => ({ getAppPowerSyncContext: () => powerSyncContext(mocks.context) }));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('vue-router')>()),
    useRoute: () => ({ params: { programId: 'program-1' } }),
    useRouter: () => ({ push: vi.fn() }),
}));

enableAutoUnmount(afterEach);

function openPage() {
    const boats = localCollection([]);
    mocks.context = {
        activeProgramIdRef: ref('program-1'),
        collections: { boats: shallowRef(boats), boat_types: shallowRef(localCollection([])) },
    };
    mountPage(AppBoatCreatePage);

    return () => boats.toArray as unknown as Record<string, unknown>[];
}

const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;

function type(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
}

/** What a screen reader says after the name of the field. */
const description = (input: HTMLInputElement) =>
    document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent;

it.each(['2,5', '2.5', '-1'])('says at the field that a capacity of « %s » is not a whole number', async (typed) => {
    const boats = openPage();
    const capacity = field(fr.boatsList.capacity);
    type(field(fr.boatsList.name), 'Alouette');
    type(capacity, typed);
    button(fr.boatsList.create).click();

    await vi.waitFor(() => expect(document.activeElement).toBe(capacity));
    expect(capacity.value).toBe(typed);
    expect(capacity.getAttribute('aria-invalid')).toBe('true');
    expect(description(capacity)).toBe('Entrez un nombre entier, 0 ou plus.');
    expect(boats()).toEqual([]);

    type(capacity, '12');
    button(fr.boatsList.create).click();
    await vi.waitFor(() => expect(boats()).toMatchObject([{ name: 'Alouette', capacity: 12 }]));
});

it.each(['10000', '99999999999', '12345678901234567890'])('says at the field that a capacity of « %s » is too large', async (typed) => {
    const boats = openPage();
    const capacity = field(fr.boatsList.capacity);
    type(field(fr.boatsList.name), 'Alouette');
    type(capacity, typed);
    button(fr.boatsList.create).click();

    await vi.waitFor(() => expect(document.activeElement).toBe(capacity));
    expect(capacity.value).toBe(typed);
    expect(description(capacity)).toBe('Trop grand : 9999 au maximum.');
    expect(boats()).toEqual([]);
});

it('goes to the first missing field', async () => {
    openPage();
    button(fr.boatsList.create).click();

    await vi.waitFor(() => expect(document.activeElement).toBe(field(fr.boatsList.name)));
    expect(description(field(fr.boatsList.capacity))).toBe(fr.boatsList.capacityRequired);
});
