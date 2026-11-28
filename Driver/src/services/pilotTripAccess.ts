import type { PilotAccess, PilotUser } from './pilotAccess';

export const getLimaDate = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find(value => value.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};

export type PilotStart = {busId: string; offline: boolean} |
  {problem: 'denied' | 'invalid-bus' | 'unavailable'};

export function createPilotTripAccess(read: (user: PilotUser) => Promise<PilotAccess>, today = getLimaDate, sessionUid?: string) {
  let pending = Promise.resolve();
  let saved: {uid: string; day: string; busId: string} | null = null;
  let connection: boolean | null = null;
  let hasConnected = false;

  const inspect = (user: PilotUser, onResult: (result: PilotAccess) => void) => {
    // Serializar verificaciones: una respuesta anterior no puede restaurar un permiso invalidado.
    const job = pending.then(async () => {
      if (sessionUid !== undefined && user.uid !== sessionUid) return {status: 'denied'} as const;
      const result = await read(user);
      if (result.status === 'authorized') saved = result.busId ? {uid: user.uid, day: today(), busId: result.busId} : null;
      if (result.status === 'denied' || (result.status === 'unavailable' && result.invalidBus)) saved = null;
      onResult(result);
      return result;
    });
    pending = job.then(() => undefined, () => undefined);
    return job;
  };

  return {
    inspect,
    setConnection(value: boolean | null) {
      connection = value;
      if (value === true) hasConnected = true;
    },
    async resolveStart(user: PilotUser, onResult: (result: PilotAccess) => void): Promise<PilotStart> {
      const result = await inspect(user, onResult);
      if (result.status === 'denied') return {problem: 'denied'};
      if (result.status === 'authorized') return result.busId ? {busId: result.busId, offline: false} : {problem: 'invalid-bus'};
      if (result.invalidBus) return {problem: 'invalid-bus'};
      // RTDB inicia en false antes de abrir la conexión; eso no confirma una caída.
      return hasConnected && connection === false && saved?.uid === user.uid && saved.day === today()
        ? {busId: saved.busId, offline: true} : {problem: 'unavailable'};
    },
  };
}
