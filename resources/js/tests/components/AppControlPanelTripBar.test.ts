import { afterEach, describe, expect, it } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { Quasar } from 'quasar';
import { createI18n } from 'vue-i18n';
import AppControlPanelTripBar from '../../components/control-panel/AppControlPanelTripBar.vue';
import type { ControlPanelTripCardModel } from '../../composables/useControlPanelDayBoard';
import { cardSeats } from '../mocks/card-seats';
import fr from '../../utilities/locales/fr';

enableAutoUnmount(afterEach);

function mountBar(plannedAt: string | null, now = '2026-06-15T14:00:00Z') {
    const card = {
        trip: { id: 'trip-1', scheduled_departure_at: '2026-06-15T15:00:00Z', capacity: 10 },
        voyage: { id: 'trip-1', status: 'ready', scheduled_departure_at: plannedAt },
        peopleOnBoard: [],
        ...cardSeats({ capacity: 10, status: 'ready' }),
    } as unknown as ControlPanelTripCardModel;

    return mount(AppControlPanelTripBar, {
        props: {
            cards: [card],
            names: { 'trip-1': { name: '11 h, Rabaska', departure: '11 h' } },
            programTimezone: 'America/Toronto',
            visibleSectionIds: [],
            nowMs: Date.parse(now),
        },
        global: { plugins: [Quasar, createI18n({ legacy: false, locale: 'fr', messages: { fr } })] },
    });
}

describe('AppControlPanelTripBar', () => {
    it('shows both times when the planned departure is not the time of the trip', () => {
        const button = mountBar('2026-06-15T15:15:00Z').get('li button');

        expect(button.get('[aria-hidden="true"] span').text()).toBe('11:00 → 11:15');
        expect(button.get('.sr-only').text()).toBe(
            'Sortie : 11 h, Rabaska, Départ prévu : 11 h 15, Embarquement, 0/10 places prises',
        );
    });

    it.each([null, '2026-06-15T15:00:00Z'])('shows only the time of the trip when the planned one is %s', (plannedAt) => {
        const button = mountBar(plannedAt).get('li button');

        expect(button.get('[aria-hidden="true"] span').text()).toBe('11:00');
        expect(button.get('.sr-only').text()).toMatch(/^11 h, Rabaska, Embarquement/);
    });

    it('says in words that a trip is late, while the panel stays open', async () => {
        const wrapper = mountBar(null);
        expect(wrapper.text()).not.toContain('En retard');

        await wrapper.setProps({ nowMs: Date.parse('2026-06-15T15:01:00Z') });

        const button = wrapper.get('li button');
        expect(button.get('[aria-hidden="true"]').text()).toContain('En retard');
        expect(button.get('.sr-only').text()).toBe('11 h, Rabaska, Embarquement, En retard, 0/10 places prises');
    });
});
