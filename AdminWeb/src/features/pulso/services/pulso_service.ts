import { readPulsoApiUrl } from '../../../shared/config/env.ts';

export const classifications = ['source-unavailable', 'insufficient-data', 'active-publishing',
  'active-publication-stale', 'inactive-finalized', 'inactive-unconfirmed',
  'recovering-pending', 'recovering-confirmed'] as const;
export type Classification = typeof classifications[number];
export type IncidentKind = 'tracking-interrupted' | 'source-unavailable';
export type CloseReason = 'publications-recovered' | 'tracking-inactive' | 'source-accessible';
export interface Incident {
  id: string;
  kind: IncidentKind;
  openedAt: number;
  updatedAt: number;
  closedAt: number | null;
  closeReason: CloseReason | null;
  durationMs: number | null;
}
export interface ObservedState {
  classification: Classification;
  monitoringActive: boolean;
  declaredActive: boolean | null;
  publicationTimestamp: number | null;
  observedTripStartedAt?: number | null;
}
export interface LastCheck {
  evaluatedAt: number;
  sourceStatus: 'ok' | 'missing' | 'unavailable';
  ageMs: number;
  freshness: 'recent' | 'old';
  staleAfterMs: number;
}
export interface ServiceState {
  status: 'ok' | 'unavailable' | 'invalid';
  evaluatedAt: number;
  ageMs: number;
  staleAfterMs: number;
  activeBuses: string[];
  invalidBuses: string[];
}
export interface BusData {
  busId: string;
  observedState: ObservedState | null;
  lastCheck: LastCheck | null;
  activeIncidents: Incident[];
  recentIncidents: Incident[];
}
export interface PulsoData {
  service: ServiceState | null;
  buses: BusData[];
  activeIncidents: (Incident & { busId: string })[];
  recentIncidents: (Incident & { busId: string })[];
  trips?: TripRecord[] | null;
}
export interface TripRecord {
  id: string;
  busId: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  incidentCount: number;
}
export class PulsoQueryError extends Error {
  readonly denied: boolean;
  constructor(denied = false) {
    super(denied ? 'La sesión no tiene acceso a PULSO. Verifica tu sesión y el permiso de administrador.' :
      'No se pudo consultar PULSO. Verifica la conexión y la configuración del Worker e intenta actualizar.');
    this.denied = denied;
  }
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const time = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const duration = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const busId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v);
function validTrip(v: unknown): v is TripRecord {
  return record(v) && typeof v.id === 'string' && v.id.length > 0 && busId(v.busId) &&
    time(v.startedAt) && time(v.endedAt) && duration(v.durationMs) &&
    v.durationMs === v.endedAt - v.startedAt && duration(v.incidentCount) && v.endedAt <= 8.64e15;
}
function validIncident(v: unknown): v is Incident {
  return record(v) && typeof v.id === 'string' && v.id.length > 0 &&
    ['tracking-interrupted', 'source-unavailable'].includes(String(v.kind)) &&
    time(v.openedAt) && time(v.updatedAt) && v.updatedAt >= v.openedAt &&
    (v.closedAt === null ? v.closeReason === null && v.durationMs === null :
      time(v.closedAt) && v.closedAt >= v.openedAt && v.durationMs === v.closedAt - v.openedAt &&
      ['publications-recovered', 'tracking-inactive', 'source-accessible'].includes(String(v.closeReason)));
}
function validIncidentWithBus(v: unknown): v is Incident & { busId: string } {
  return validIncident(v) && busId((v as unknown as Record<string, unknown>).busId);
}
function validBusList(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= 500 && v.every(busId) && new Set(v).size === v.length;
}
function validService(v: unknown): v is ServiceState {
  return record(v) && ['ok', 'unavailable', 'invalid'].includes(String(v.status)) &&
    time(v.evaluatedAt) && duration(v.ageMs) && time(v.staleAfterMs) &&
    validBusList(v.activeBuses) && validBusList(v.invalidBuses);
}
function validCheck(v: unknown): v is LastCheck {
  return record(v) && time(v.evaluatedAt) && duration(v.ageMs) && time(v.staleAfterMs) &&
    ['recent', 'old'].includes(String(v.freshness)) &&
    ['ok', 'missing', 'unavailable'].includes(String(v.sourceStatus));
}
function validState(v: unknown, check: LastCheck): v is ObservedState {
  return record(v) && classifications.includes(v.classification as Classification) &&
    typeof v.monitoringActive === 'boolean' &&
    (v.declaredActive === null || typeof v.declaredActive === 'boolean') &&
    (v.publicationTimestamp === null || time(v.publicationTimestamp)) &&
    // Campo aditivo: la API anterior no lo entrega durante la transición.
    (v.observedTripStartedAt === undefined || v.observedTripStartedAt === null ||
      (time(v.observedTripStartedAt) && v.observedTripStartedAt <= check.evaluatedAt && v.monitoringActive));
}
function validBus(v: unknown): v is BusData {
  if (!record(v) || !busId(v.busId) ||
    !Array.isArray(v.activeIncidents) || !v.activeIncidents.every(validIncident) ||
    v.activeIncidents.some(item => item.closedAt !== null) ||
    !Array.isArray(v.recentIncidents) || v.recentIncidents.length > 20 ||
    !v.recentIncidents.every(validIncident)) return false;
  if (v.observedState === null || v.lastCheck === null) {
    return v.observedState === null && v.lastCheck === null;
  }
  return validCheck(v.lastCheck) && validState(v.observedState, v.lastCheck);
}

// Una respuesta HTML del proxy o un contrato incompleto nunca significan D1 vacía.
export function parsePulsoData(value: unknown): PulsoData {
  if (!record(value) || !(value.service === null || validService(value.service)) ||
    !Array.isArray(value.buses) || !value.buses.every(validBus) ||
    !Array.isArray(value.activeIncidents) || !value.activeIncidents.every(validIncidentWithBus) ||
    value.activeIncidents.some(item => item.closedAt !== null) ||
    !Array.isArray(value.recentIncidents) || value.recentIncidents.length > 20 ||
    !value.recentIncidents.every(validIncidentWithBus)) throw new PulsoQueryError();
  const buses = value.buses as BusData[];
  const busIds = new Set(buses.map(bus => bus.busId));
  if (busIds.size !== buses.length) throw new PulsoQueryError();
  const service = value.service as ServiceState | null;
  if (service && [...service.activeBuses, ...service.invalidBuses].some(id => !busIds.has(id))) throw new PulsoQueryError();
  if ([...value.activeIncidents, ...value.recentIncidents].some(item => !busIds.has((item as { busId: string }).busId))) {
    throw new PulsoQueryError();
  }
  const data = value as unknown as PulsoData;
  if (value.trips === undefined) return data;
  const trips = value.trips;
  return { ...data, trips: Array.isArray(trips) && trips.length <= 200 && trips.every(validTrip) &&
    new Set(trips.map(trip => trip.id)).size === trips.length ? trips : null };
}

export async function getPulso(
  getToken: () => Promise<string | null>, signal: AbortSignal, fetchImpl: typeof fetch = fetch, apiOrigin?: string,
): Promise<PulsoData> {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  let onAbort: () => void = () => {};
  try {
    bounded.throwIfAborted();
    const url = readPulsoApiUrl(apiOrigin);
    return await Promise.race([
      (async () => {
        const token = await getToken();
        bounded.throwIfAborted();
        if (!token) throw new PulsoQueryError(true);
        const response = await fetchImpl(url, {
          method: 'GET', headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store', redirect: 'error', credentials: 'omit', signal: bounded,
        });
        if (response.status === 401 || response.status === 403) throw new PulsoQueryError(true);
        if (!response.ok) throw new PulsoQueryError();
        return parsePulsoData(await response.json());
      })(),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new PulsoQueryError());
        bounded.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } catch (error) {
    throw error instanceof PulsoQueryError ? error : new PulsoQueryError();
  } finally { bounded.removeEventListener('abort', onAbort); }
}
