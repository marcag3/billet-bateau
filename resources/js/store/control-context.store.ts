import { defineStore } from 'pinia';
import { normalizeCalendarYmd } from '../utilities/control-panel-day-board';

export type ControlContextProgramDateState = {
    /** Date that staff chose, or `null` to follow today: `useControlDayDateRoute()` resolves it. */
    selectedDateYmd: string | null;
    showAllDates: boolean;
    showFinishedTrips: boolean;
};

function defaultProgramDateState(routeDate?: unknown): ControlContextProgramDateState {
    return {
        selectedDateYmd: normalizeCalendarYmd(routeDate),
        showAllDates: false,
        showFinishedTrips: false,
    };
}

export const useControlContextStore = defineStore('controlContext', {
    state: () => ({
        dateByProgramId: {} as Record<string, ControlContextProgramDateState>,
    }),
    actions: {
        ensureProgram(programId: string, routeDate?: unknown): ControlContextProgramDateState {
            const pid = programId.trim();
            if (pid.length === 0) {
                return defaultProgramDateState(routeDate);
            }

            const existing = this.dateByProgramId[pid];
            if (existing != null) {
                return existing;
            }

            const next = defaultProgramDateState(routeDate);
            this.dateByProgramId[pid] = next;
            return next;
        },

        getProgramState(programId: string, routeDate?: unknown): ControlContextProgramDateState {
            return this.ensureProgram(programId, routeDate);
        },

        setSelectedDateYmd(programId: string, ymd: string | null): void {
            const pid = programId.trim();
            if (pid.length === 0) {
                return;
            }

            const state = this.ensureProgram(pid);
            state.selectedDateYmd = normalizeCalendarYmd(ymd);
            state.showAllDates = false;
        },

        setShowAllDates(programId: string, showAllDates: boolean): void {
            const pid = programId.trim();
            if (pid.length === 0) {
                return;
            }

            const state = this.ensureProgram(pid);
            state.showAllDates = showAllDates;
        },

        setShowFinishedTrips(programId: string, showFinishedTrips: boolean): void {
            const pid = programId.trim();
            if (pid.length === 0) {
                return;
            }

            const state = this.ensureProgram(pid);
            state.showFinishedTrips = showFinishedTrips;
        },
    },
});
