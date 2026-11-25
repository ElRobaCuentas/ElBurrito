import { get, push, ref, update, type Database } from 'firebase/database';
import { getLimaDateString, isDateOnOrAfter, isValidDateString } from '../../../shared/utils/date.ts';
import { isValidDni } from '../../../shared/utils/dni.ts';
import { asRecord, isPathKey, planPilotDirectory, type Records } from './pilotDirectory.ts';

async function readSources(db: Database) {
  const [assignments, drivers, buses, directory] = await Promise.all(
    ['asignaciones', 'choferes', 'buses', 'directorioPiloto'].map(path => get(ref(db, path))),
  );
  const records = (snapshot: typeof assignments): Records => {
    if (snapshot.exists() && !snapshot.hasChildren()) {
      throw new Error(`La colección /${snapshot.key} no contiene registros; se canceló la proyección.`);
    }
    const entries: [string, unknown][] = [];
    snapshot.forEach(child => { entries.push([child.key, child.val()]); });
    return Object.fromEntries(entries);
  };
  return {
    assignments: records(assignments), drivers: records(drivers), buses: records(buses),
    directory: directory.val() as unknown,
  };
}

function datesFor(assignments: Records, field: 'choferId' | 'busId', value: string) {
  const dates = new Set<string>();
  for (const raw of Object.values(assignments)) {
    const row = asRecord(raw);
    if (row?.[field] === value && typeof row.fecha === 'string' && isValidDateString(row.fecha)) dates.add(row.fecha);
  }
  return dates;
}

export function createPilotDirectoryWriter(db: Database, currentUid: () => string | undefined, clock = () => new Date()) {
  let tail: Promise<unknown> = Promise.resolve();
  type State = Awaited<ReturnType<typeof readSources>>;
  type Change = (state: State, today: string, uid: string) => {
    origin: Records; dates: ReadonlySet<string>;
  } | Promise<{ origin: Records; dates: ReadonlySet<string> }>;

  function run(change?: Change) {
    const uid = currentUid();
    const assertSession = () => {
      if (!uid || currentUid() !== uid) throw new Error('No hay una sesión administrativa vigente para esta operación.');
      return uid;
    };
    const job = tail.then(async () => {
      const adminUid = assertSession();
      const state = await readSources(db);
      assertSession();
      const today = getLimaDateString(clock());
      const mutation = await change?.(state, today, adminUid);
      const plan = planPilotDirectory(state, state.directory, today, mutation?.dates);
      const updates = { ...mutation?.origin, ...plan.updates };
      assertSession();
      // La cola cubre lectura, cálculo y confirmación, incluso si el servidor rechaza la escritura.
      if (Object.keys(updates).length) await update(ref(db), updates);
      return { issues: plan.issues, upsertedDays: plan.upsertedDays, removedDays: plan.removedDays };
    });
    tail = job.catch(() => undefined);
    return job;
  }

  return {
    async createAssignment(choferId: string, busId: string, fecha: string) {
      await run((state, today, uid) => {
        const date = fecha.trim();
        if (!isValidDateString(date)) throw new Error('La fecha de la asignación no es válida.');
        if (date < today) throw new Error('No se pueden crear asignaciones para fechas anteriores a hoy.');
        if (!isValidDni(choferId) || !isPathKey(busId)) throw new Error('El conductor o el bus de la asignación no es válido.');
        if (Object.values(state.assignments).some(raw => {
          const row = asRecord(raw);
          return row?.choferId === choferId && row.fecha === date && row.activo === true;
        })) throw new Error('El conductor ya tiene un bus asignado para esa fecha.');

        const id = push(ref(db, 'asignaciones')).key;
        if (!id) throw new Error('No se pudo generar el ID de la asignación.');
        const row = { choferId, busId, fecha: date, activo: true, createdAt: clock().getTime(), createdBy: uid };
        state.assignments[id] = row;
        return { origin: { [`asignaciones/${id}`]: row }, dates: new Set([date]) };
      });
      return true;
    },

    async cancelAssignment(id: string) {
      await run(state => {
        const row = isPathKey(id) && Object.hasOwn(state.assignments, id) && asRecord(state.assignments[id]);
        if (!row) throw new Error('No existe la asignación.');
        state.assignments[id] = { ...row, activo: false };
        return {
          origin: { [`asignaciones/${id}/activo`]: false },
          dates: new Set(typeof row.fecha === 'string' ? [row.fecha] : []),
        };
      });
      return true;
    },

    async updateDriver(dni: string, fields: { nombre: string; apellidos: string } | { activo: boolean }) {
      await run(state => {
        const profile = isValidDni(dni) && asRecord(state.drivers[dni]);
        if (!profile) throw new Error('No existe el conductor.');
        const values = 'activo' in fields ? { activo: fields.activo } : {
          nombre: fields.nombre.trim(), apellidos: fields.apellidos.trim(),
        };
        state.drivers[dni] = { ...profile, ...values };
        const origin = Object.fromEntries(Object.entries(values).map(([key, value]) => [`choferes/${dni}/${key}`, value]));
        return { origin, dates: datesFor(state.assignments, 'choferId', dni) };
      });
      return true;
    },

    async createDriver(dni: string, name: { nombre: string; apellidos: string }, createAccount: () => Promise<string>) {
      await run(async (state, _today, uid) => {
        if (!isValidDni(dni)) throw new Error('El DNI debe tener exactamente 8 dígitos numéricos.');
        if (Object.hasOwn(state.drivers, dni)) throw new Error('Ya existe un conductor registrado con este DNI.');
        const driverUid = await createAccount();
        const profile = {
          nombre: name.nombre.trim(), apellidos: name.apellidos.trim(), activo: true,
          uid: driverUid, creadoEn: clock().getTime(), creadoPor: uid,
        };
        state.drivers[dni] = profile;
        return {
          origin: { [`choferes/${dni}`]: profile, [`choferes_uids/${driverUid}`]: dni },
          dates: datesFor(state.assignments, 'choferId', dni),
        };
      });
      return true;
    },

    async createBus(id: string) {
      await run((state, _today, uid) => {
        if (!isPathKey(id)) throw new Error('La placa no es válida.');
        if (Object.hasOwn(state.buses, id)) throw new Error('Ya existe un bus registrado con esta placa.');
        const bus = { activo: true, creadoEn: clock().getTime(), creadoPor: uid };
        state.buses[id] = bus;
        return {
          origin: { [`buses/${id}`]: bus, [`ubicacion_buses/${id}`]: { isActive: false } },
          dates: datesFor(state.assignments, 'busId', id),
        };
      });
      return true;
    },

    async deleteBus(id: string) {
      await run((state, today) => {
        if (!isPathKey(id)) throw new Error('La placa no es válida.');
        const hasActiveAssignment = Object.values(state.assignments).some(raw => {
          const row = asRecord(raw);
          return row?.busId === id && row.activo === true && typeof row.fecha === 'string'
            && isDateOnOrAfter(row.fecha, today);
        });
        if (hasActiveAssignment) throw new Error('No se puede eliminar un bus con asignaciones activas de hoy o futuras.');
        delete state.buses[id];
        const dates = datesFor(state.assignments, 'busId', id);
        for (const date of Object.keys(asRecord(asRecord(state.directory)?.[id]) ?? {})) dates.add(date);
        return { origin: { [`buses/${id}`]: null, [`ubicacion_buses/${id}`]: null }, dates };
      });
      return true;
    },

    async toggleBus(id: string, activo: boolean) {
      await run(state => {
        if (!isPathKey(id) || !Object.hasOwn(state.buses, id)) throw new Error('No existe el bus.');
        // La elegibilidad del directorio exige existencia, no el estado del bus.
        return { origin: { [`buses/${id}/activo`]: activo }, dates: new Set() };
      });
      return true;
    },

    rebuild: () => run(),
  };
}
