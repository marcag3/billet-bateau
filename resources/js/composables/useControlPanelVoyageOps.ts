import { useControlVoyageAdminOps } from './useControlVoyageAdminOps';

export function useControlPanelVoyageOps() {
    const ops = useControlVoyageAdminOps();

    return {
        startDeparture: ops.startDeparture,
        markArrival: ops.markArrival,
        revertDeparture: ops.revertDeparture,
        addPassenger: ops.addPassenger,
        removePassenger: ops.removePassenger,
        cancelTrip: ops.cancelTrip,
        uncancelTrip: ops.uncancelTrip,
    };
}
