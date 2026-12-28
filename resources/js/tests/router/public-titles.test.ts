import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PublicEntry from '../../PublicEntry.vue';
import { quasarOptions } from '../../quasar.options';
import router from '../../router/public';
import { i18n } from '../../utilities/i18n';
import fr from '../../utilities/locales/fr';

const TOKEN = 'a'.repeat(64);

let wrapper: VueWrapper;

async function goTo(address: string): Promise<void> {
    await router.push(address);
    await settle();
}

async function settle(): Promise<void> {
    await vi.dynamicImportSettled();
    await flushPromises();
}

beforeEach(async () => {
    i18n.global.locale.value = 'fr';
    document.head.innerHTML = '<meta name="application-name" content="Croisières du Fleuve"><title>Sent by the server</title>';
    vi.stubGlobal('fetch', async (path: string) => {
        if (path === '/api/customer/session') {
            return Response.json({ customer: null });
        }
        if (path.startsWith('/api/public/bookings/')) {
            return Response.json({ valid: true, data: {} });
        }
        if (path === '/api/public/programs/absent') {
            return Response.json({}, { status: 404 });
        }
        return Response.json({ data: { name: 'Rabaska', trips: [], ticket_types: [] } });
    });
});

afterEach(() => {
    wrapper.unmount();
    vi.unstubAllGlobals();
});

async function open(address: string): Promise<void> {
    await router.push(address);
    wrapper = mount(PublicEntry, { global: { plugins: [[Quasar, quasarOptions], i18n, router] } });
    await settle();
}

it.each([
    ['/', 'Croisières du Fleuve', 'Croisières du Fleuve'],
    ['/programs/rabaska', 'Rabaska – Croisières du Fleuve', 'Rabaska – Croisières du Fleuve'],
    [`/bookings/cancel/${TOKEN}`, 'Annuler la réservation – Croisières du Fleuve', 'Cancel booking – Croisières du Fleuve'],
    [`/bookings/confirm/${TOKEN}`, 'Confirmer votre présence – Croisières du Fleuve', 'Confirm you are coming – Croisières du Fleuve'],
    ['/customer/login', 'Connexion – Croisières du Fleuve', 'Sign in – Croisières du Fleuve'],
    ['/page/absente', 'Page introuvable – Croisières du Fleuve', 'Page not found – Croisières du Fleuve'],
])('gives %s its title, in the language of the guest', async (address, french, english) => {
    await open(address);
    expect(document.title).toBe(french);

    i18n.global.locale.value = 'en';
    await flushPromises();

    expect(document.title).toBe(english);
});

it.each([
    ['/programs/absent', fr.publicProgram.notFound],
    ['/customer/link', fr.publicCustomerLink.invalidLink],
])('gives %s, which has nothing to show, the reason that the page gives', async (address, reason) => {
    await open(address);

    expect(wrapper.get('h1').text()).toBe(reason);
    expect(document.title).toBe(`${reason} – Croisières du Fleuve`);
});

it('changes the title at each page', async () => {
    await open('/programs/rabaska');

    await goTo('/customer/bookings');
    expect(document.title).toBe('Mes réservations – Croisières du Fleuve');

    await goTo('/');
    expect(document.title).toBe('Croisières du Fleuve');

    await goTo('/programs/rabaska');
    await goTo('/programs/absent');
    expect(document.title).toBe(`${fr.publicProgram.notFound} – Croisières du Fleuve`);

    await goTo('/');
    expect(document.title).toBe('Croisières du Fleuve');
});

it('keeps the title of the server while the program loads', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));

    await open('/programs/rabaska');

    expect(document.title).toBe('Sent by the server');
});
