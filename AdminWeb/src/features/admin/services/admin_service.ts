import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword, getAuth, initializeAuth, inMemoryPersistence,
  signOut,
} from 'firebase/auth';
import {
  get, onValue, ref, remove, set, update,
} from 'firebase/database';
import {
  connectT04TemporaryAuth, firebaseConfig, firebaseDatabase,
} from '../../../shared/config/firebase';
import { getLimaDateString, isDateOnOrAfter } from '../../../shared/utils/date';
import { isValidDni, normalizeDni } from '../../../shared/utils/dni';
import { createPilotDirectoryWriter } from './pilotDirectoryWriter';
import { createMonthlyScheduleWriter } from './monthlySchedule';

export interface Chofer {
  dni: string;
  nombre: string;
  apellidos: string;
  activo: boolean;
  uid?: string;
  creadoEn?: number;
  creadoPor?: string | null;
}

export interface Bus {
  placa: string;
  activo: boolean;
  creadoEn?: number;
  creadoPor?: string | null;
}

export interface Asignacion {
  id: string;
  choferId: string;
  busId: string;
  fecha: string;
  activo: boolean;
  // Campos legacy de solo lectura para registros históricos. CENTRAL ya no los escribe.
  turnos?: { inicio: number; fin: number }[];
  horaInicio?: number;
  horaFin?: number;
  createdAt?: number;
  createdBy?: string;
}

export interface Administrador {
  uid: string;
  dni?: string;
  nombres?: string;
  apellidos?: string;
  correo?: string;
  creadoEn?: number;
  creadoPor?: string | null;
}

const CHOFERES_PATH = '/choferes';
const BUSES_PATH = '/buses';
const OPERATING_BUS_PATH = '/busOperativo';
const ASIGNACIONES_PATH = '/asignaciones';
const ADMINISTRADORES_PATH = '/administradores';
const pilotDirectory = createPilotDirectoryWriter(firebaseDatabase, () => getAuth().currentUser?.uid);
const saveMonthlySchedule = createMonthlyScheduleWriter(firebaseDatabase, () => getAuth().currentUser?.uid);

export const AdminService = {
  saveMonthlySchedule,

  subscribeToOperatingBus: (onUpdate: (busId: string | null) => void, onError: () => void) =>
    onValue(ref(firebaseDatabase, OPERATING_BUS_PATH), snapshot => {
      const value: unknown = snapshot.val();
      onUpdate(typeof value === 'string' ? value : null);
    }, onError),

  setOperatingBus: (busId: string) => set(ref(firebaseDatabase, OPERATING_BUS_PATH), busId),
  // ============================
  // GESTIÓN DE CHOFERES
  // ============================

  // 1. Escuchar lista de choferes en tiempo real
  subscribeToChoferes: (onUpdate: (choferes: Chofer[]) => void) => {
    const dbRef = ref(firebaseDatabase, CHOFERES_PATH);
    const unsubscribe = onValue(
      dbRef,
      snapshot => {
        const data = snapshot.val();
        if (!data) {
          onUpdate([]);
          return;
        }
        const parsed = Object.keys(data).map(key => ({
          dni: key,
          ...data[key],
        }));
        onUpdate(parsed);
      },
      error => {
        console.error('[Firebase Error - Choferes]:', error);
        onUpdate([]);
      },
    );
    return unsubscribe;
  },

  // 2. Crear Chofer (Auth + Realtime Database)
  createChofer: async (chofer: Omit<Chofer, 'activo'>) => {
    const dni = normalizeDni(chofer.dni);
    return pilotDirectory.createDriver(dni, chofer, async () => {
      const email = `${dni}@conductor.com`;
      // La sesión de la cuenta recién creada no reemplaza la del administrador.
      const tempApp = initializeApp(firebaseConfig, `reg_${Date.now()}`);
      try {
        const tempAuth = initializeAuth(tempApp, { persistence: inMemoryPersistence });
        connectT04TemporaryAuth(tempAuth);
        const { user } = await createUserWithEmailAndPassword(tempAuth, email, dni);
        await signOut(tempAuth);
        return user.uid;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === 'auth/email-already-in-use') {
          throw new Error(
            `Ya existe una cuenta de autenticación con el correo ${email} sin su nodo en la base de datos. ` +
              'Bórrala desde la consola de Firebase (Authentication) e inténtalo de nuevo.',
          );
        }
        throw new Error(
          `Error al crear la cuenta de autenticación: ${(error as Error).message}`,
        );
      } finally {
        await deleteApp(tempApp);
      }
    });
  },

  // 3. Toggle Activo / Inactivo
  toggleChoferStatus: async (dni: string, newStatus: boolean) => {
    try {
      return await pilotDirectory.updateDriver(dni, { activo: newStatus });
    } catch (error) {
      console.error('Error actualizando estado del chofer:', error);
      return false;
    }
  },

  // ============================
  // GESTIÓN DE BUSES
  // ============================

  // 1. Escuchar lista de buses en tiempo real
  subscribeToBuses: (onUpdate: (buses: Bus[]) => void) => {
    const dbRef = ref(firebaseDatabase, BUSES_PATH);
    const unsubscribe = onValue(
      dbRef,
      snapshot => {
        const data = snapshot.val();
        if (!data) {
          onUpdate([]);
          return;
        }
        const parsed = Object.keys(data).map(key => ({
          placa: key,
          ...data[key],
        }));
        onUpdate(parsed);
      },
      error => {
        console.error('[Firebase Error - Buses]:', error);
        onUpdate([]);
      },
    );
    return unsubscribe;
  },

  // 2. Crear Bus
  createBus: (busData: Omit<Bus, 'activo'>) => pilotDirectory.createBus(busData.placa.toUpperCase().trim()),

  // 3. Toggle Activo / Inactivo Bus
  toggleBusStatus: async (placa: string, newStatus: boolean) => {
    try {
      return await pilotDirectory.toggleBus(placa, newStatus);
    } catch (error) {
      console.error('Error actualizando estado del bus:', error);
      return false;
    }
  },

  // ============================
  // GESTIÓN DE ASIGNACIONES
  // ============================

  // 1. Obtener fecha de hoy en America/Lima (YYYY-MM-DD)
  getTodayDateString: () => getLimaDateString(),

  // 2. Escuchar asignaciones de una fecha en tiempo real
  subscribeToAsignacionesPorFecha: (
    fecha: string,
    onUpdate: (asignaciones: Asignacion[]) => void,
  ) => {
    const dbRef = ref(firebaseDatabase, ASIGNACIONES_PATH);

    const unsubscribe = onValue(
      dbRef,
      snapshot => {
        const data = snapshot.val();
        if (!data) {
          onUpdate([]);
          return;
        }

        const parsed: Asignacion[] = [];
        Object.keys(data).forEach(key => {
          const item = data[key];
          if (item.fecha === fecha && item.activo === true) {
            parsed.push({ id: key, ...item });
          }
        });
        onUpdate(parsed);
      },
      error => {
        console.error('[Firebase Error - Asignaciones]:', error);
        onUpdate([]);
      },
    );
    return unsubscribe;
  },

  // 3. Crear Asignación
  createAsignacion: (choferId: string, busId: string, fecha: string) => pilotDirectory.createAssignment(choferId, busId, fecha),

  // 4. Cancelar Asignación (Desactivarla)
  cancelarAsignacion: async (asignacionId: string) => {
    try {
      return await pilotDirectory.cancelAssignment(asignacionId);
    } catch (error) {
      console.error('Error cancelando asignación:', error);
      return false;
    }
  },

  // ============================
  // EDICIÓN Y ELIMINACIÓN
  // ============================

  // 5. Verificar si un bus tiene asignación activa de hoy o futura
  hasActiveOrFutureBusAssignment: async (placa: string): Promise<boolean> => {
    const today = AdminService.getTodayDateString();
    const snapshot = await get(ref(firebaseDatabase, ASIGNACIONES_PATH));
    if (!snapshot.exists()) return false;
    const data = snapshot.val() as Record<string, Asignacion>;
    return Object.values(data).some(
      (a: Asignacion) => a.busId === placa
        && a.activo === true
        && isDateOnOrAfter(a.fecha, today),
    );
  },

  // 6. Editar conductor (nombre y apellidos)
  updateChofer: (dni: string, data: { nombre: string; apellidos: string }) => pilotDirectory.updateDriver(dni, data),

  // 7. Eliminar bus (RTDB + ubicacion_buses)
  deleteBus: (placa: string) => pilotDirectory.deleteBus(placa),

  // ============================
  // GESTIÓN DE ADMINS
  // ============================

  // 8. Crear Admin (Auth + RTDB)
  createAdmin: async (dni: string, nombres: string, apellidos: string, password: string) => {
    const dniNormalizado = normalizeDni(dni);
    if (!isValidDni(dniNormalizado)) {
      throw new Error('El DNI debe tener exactamente 8 dígitos numéricos.');
    }

    const adminRef = ref(firebaseDatabase, `${ADMINISTRADORES_PATH}`);

    // Verificar que no exista otro admin con el mismo DNI
    const snapshot = await get(adminRef);
    if (snapshot.exists()) {
      const data = snapshot.val() as Record<string, Administrador>;
      const yaExiste = Object.values(data).some(
        (a: Administrador) => a.dni === dniNormalizado,
      );
      if (yaExiste) throw new Error('Ya existe un administrador registrado con este DNI.');
    }

    const email = `${dniNormalizado}@admin.com`;

    // App temporal con auth en memoria (no toca localStorage del admin actual)
    const tempApp = initializeApp(firebaseConfig, `admin_${Date.now()}`);
    const tempAuth = initializeAuth(tempApp, { persistence: inMemoryPersistence });

    // Bloque 1: crear la cuenta Auth (app temporal)
    let credential;
    try {
      connectT04TemporaryAuth(tempAuth);
      credential = await createUserWithEmailAndPassword(tempAuth, email, password);
      await signOut(tempAuth);
      await deleteApp(tempApp);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'auth/email-already-in-use') {
        throw new Error(
          `Ya existe una cuenta de autenticación con el correo ${email} sin su nodo en la base de datos. ` +
            'Bórrala desde la consola de Firebase (Authentication) e inténtalo de nuevo.',
        );
      }
      throw new Error(
        `Error al crear la cuenta de autenticación: ${(error as Error).message}`,
      );
    }

    // Bloque 2: escribir el nodo en /administradores (RTDB, app principal)
    try {
      await set(
        ref(firebaseDatabase, `${ADMINISTRADORES_PATH}/${credential.user.uid}`),
        {
          dni: dniNormalizado,
          nombres: nombres.trim(),
          apellidos: apellidos.trim(),
          correo: email,
          creadoEn: Date.now(),
          creadoPor: getAuth().currentUser?.uid ?? null,
        },
      );
      return true;
    } catch (error) {
      throw new Error(
        `Error al guardar los datos del administrador: ${(error as Error).message}`,
      );
    }
  },

  // 9. Suscripción en tiempo real a administradores
  subscribeToAdministradores: (onUpdate: (admins: Administrador[]) => void) => {
    const dbRef = ref(firebaseDatabase, ADMINISTRADORES_PATH);
    const unsubscribe = onValue(
      dbRef,
      snapshot => {
        const data = snapshot.val();
        if (!data) {
          onUpdate([]);
          return;
        }
        const parsed = Object.keys(data).map(key => ({
          uid: key,
          ...data[key],
        }));
        onUpdate(parsed);
      },
      error => {
        console.error('[Firebase Error - Administradores]:', error);
        onUpdate([]);
      },
    );
    return unsubscribe;
  },

  // 10. Editar admin (nombre/apellidos)
  updateAdmin: async (uid: string, data: { nombres: string; apellidos: string }) => {
    await update(ref(firebaseDatabase, `${ADMINISTRADORES_PATH}/${uid}`), {
      nombres: data.nombres.trim(),
      apellidos: data.apellidos.trim(),
    });
    return true;
  },

  // 11. Eliminar admin (RTDB; la cuenta Auth se borra manualmente en consola)
  deleteAdmin: async (uid: string) => {
    await remove(ref(firebaseDatabase, `${ADMINISTRADORES_PATH}/${uid}`));
    return true;
  },

  // 12. Obtener datos de un admin (para mostrar identidad en sesión)
  getAdministrador: async (uid: string): Promise<Administrador | null> => {
    const snapshot = await get(ref(firebaseDatabase, `${ADMINISTRADORES_PATH}/${uid}`));
    if (!snapshot.exists()) return null;
    const val = snapshot.val();
    if (val === true) return { uid };
    return { uid, ...val };
  },
};
