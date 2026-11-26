import { get, push, ref, update, type Database } from 'firebase/database';
import { isValidDni } from '../../../shared/utils/dni.ts';
import { withTimeout } from '../../../shared/utils/timeout.ts';
import { asRecord, isPathKey, visibleName } from './pilotDirectory.ts';

export type MonthlySchedule = { busPrevistoId: string; conductores?: Record<string, true> };
export const isValidMonth = (month: string) => /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month);

export function partitionScheduledDrivers<T extends { dni: string; activo: boolean }>(drivers: T[], selected: string[]) {
  return {
    available: drivers.filter(driver => driver.activo === true),
    previouslySelected: drivers.filter(driver => driver.activo !== true && selected.includes(driver.dni)),
  };
}

export function createMonthlyScheduleWriter(db: Database, currentUid: () => string | undefined) {
  let tail: Promise<unknown> = Promise.resolve();
  return (month: string, busId: string, driverIds: string[]) => {
    const uid = currentUid();
    const assertSession = () => {
      if (!uid || uid !== currentUid()) throw new Error('No hay una sesión administrativa vigente.');
    };
    const job = tail.then(async () => {
      assertSession();
      if (!isValidMonth(month) || !isPathKey(busId) || /\s/.test(busId)) throw new Error('Selecciona un mes y un bus válidos.');
      if (new Set(driverIds).size !== driverIds.length || driverIds.some(id => !isValidDni(id))) {
        throw new Error('La selección de conductores no es válida.');
      }
      const [bus, drivers] = await withTimeout(Promise.all([
        get(ref(db, `buses/${busId}`)), get(ref(db, 'choferes')),
      ]), 10000);
      assertSession();
      if (!bus.exists()) throw new Error('El bus seleccionado ya no está registrado.');
      const profiles = asRecord(drivers.val()) ?? {};
      const names = driverIds.map(id => {
        const profile = asRecord(profiles[id]);
        const name = profile && visibleName(profile);
        if (!profile || !name) {
          throw new Error('Uno de los conductores seleccionados ya no está registrado o no tiene nombre válido.');
        }
        return name;
      });
      const conductores: Record<string, true> = Object.fromEntries(driverIds.map(id => [id, true]));
      const directory = Object.fromEntries(names.map(name => {
        const key = push(ref(db, `directorioMensualPiloto/${month}`)).key;
        if (!key) throw new Error('No se pudo generar el identificador del directorio.');
        return [key, { nombreVisible: name }];
      }));
      const schedule: MonthlySchedule = { busPrevistoId: busId };
      if (driverIds.length) schedule.conductores = conductores;
      assertSession();
      await update(ref(db), {
        [`programacionMensual/${month}`]: schedule,
        [`directorioMensualPiloto/${month}`]: driverIds.length ? directory : null,
      });
    });
    tail = job.catch(() => undefined);
    return job;
  };
}
