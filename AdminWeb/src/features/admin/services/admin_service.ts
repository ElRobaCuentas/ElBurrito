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
import { isValidDni, normalizeDni } from '../../../shared/utils/dni';
import { createMonthlyScheduleWriter } from './monthlySchedule';
import { isPathKey } from './pilotDirectory';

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
const ADMINISTRADORES_PATH = '/administradores';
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

  // 2. Crear perfil de conductor
  createChofer: async (chofer: Omit<Chofer, 'activo'>) => {
    const dni = normalizeDni(chofer.dni);
    if (!isValidDni(dni)) throw new Error('El DNI debe tener exactamente 8 dígitos numéricos.');
    const uid = getAuth().currentUser?.uid;
    if (!uid) throw new Error('No hay una sesión administrativa vigente.');
    const target = ref(firebaseDatabase, `${CHOFERES_PATH}/${dni}`);
    if ((await get(target)).exists()) throw new Error('Ya existe un conductor registrado con este DNI.');
    if (getAuth().currentUser?.uid !== uid) throw new Error('No hay una sesión administrativa vigente.');
    await set(target, { nombre: chofer.nombre.trim(), apellidos: chofer.apellidos.trim(), activo: true, creadoEn: Date.now(), creadoPor: uid });
    return true;
  },

  // 3. Toggle Activo / Inactivo
  toggleChoferStatus: async (dni: string, newStatus: boolean) => {
    try {
      if (!isValidDni(dni)) throw new Error('El DNI no es válido.');
      const uid = getAuth().currentUser?.uid;
      if (!uid) throw new Error('No hay una sesión administrativa vigente.');
      const target = ref(firebaseDatabase, `${CHOFERES_PATH}/${dni}`);
      if (!(await get(target)).exists()) throw new Error('No existe el conductor.');
      if (getAuth().currentUser?.uid !== uid) throw new Error('No hay una sesión administrativa vigente.');
      await update(target, { activo: newStatus });
      return true;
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
  createBus: async (busData: Omit<Bus, 'activo'>) => {
    const placa = busData.placa.toUpperCase().trim();
    if (!isPathKey(placa)) throw new Error('La placa no es válida.');
    const uid = getAuth().currentUser?.uid;
    if (!uid) throw new Error('No hay una sesión administrativa vigente.');
    if ((await get(ref(firebaseDatabase, `${BUSES_PATH}/${placa}`))).exists()) throw new Error('Ya existe un bus registrado con esta placa.');
    if (getAuth().currentUser?.uid !== uid) throw new Error('No hay una sesión administrativa vigente.');
    await update(ref(firebaseDatabase), { [`buses/${placa}`]: { activo: true, creadoEn: Date.now(), creadoPor: uid }, [`ubicacion_buses/${placa}`]: { isActive: false } });
    return true;
  },

  // 3. Toggle Activo / Inactivo Bus
  toggleBusStatus: async (placa: string, newStatus: boolean) => {
    try {
      if (!isPathKey(placa)) throw new Error('La placa no es válida.');
      const uid = getAuth().currentUser?.uid;
      if (!uid) throw new Error('No hay una sesión administrativa vigente.');
      const target = ref(firebaseDatabase, `${BUSES_PATH}/${placa}`);
      if (!(await get(target)).exists()) throw new Error('No existe el bus.');
      if (getAuth().currentUser?.uid !== uid) throw new Error('No hay una sesión administrativa vigente.');
      await update(target, { activo: newStatus });
      return true;
    } catch (error) {
      console.error('Error actualizando estado del bus:', error);
      return false;
    }
  },

  updateChofer: async (dni: string, data: { nombre: string; apellidos: string }) => {
    if (!isValidDni(dni)) throw new Error('El DNI no es válido.');
    const uid = getAuth().currentUser?.uid;
    if (!uid) throw new Error('No hay una sesión administrativa vigente.');
    const target = ref(firebaseDatabase, `${CHOFERES_PATH}/${dni}`);
    if (!(await get(target)).exists()) throw new Error('No existe el conductor.');
    if (getAuth().currentUser?.uid !== uid) throw new Error('No hay una sesión administrativa vigente.');
    await update(target, { nombre: data.nombre.trim(), apellidos: data.apellidos.trim() });
    return true;
  },

  deleteBus: async (placa: string) => {
    if (!isPathKey(placa)) throw new Error('La placa no es válida.');
    const uid = getAuth().currentUser?.uid;
    if (!uid) throw new Error('No hay una sesión administrativa vigente.');
    if ((await get(ref(firebaseDatabase, OPERATING_BUS_PATH))).val() === placa) throw new Error('Selecciona otro bus operativo antes de eliminar este bus.');
    if (getAuth().currentUser?.uid !== uid) throw new Error('No hay una sesión administrativa vigente.');
    await update(ref(firebaseDatabase), { [`buses/${placa}`]: null, [`ubicacion_buses/${placa}`]: null });
    return true;
  },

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
