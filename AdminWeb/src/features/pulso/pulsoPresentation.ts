import type { BusData, Classification, CloseReason, IncidentKind, LastCheck, ServiceState, TripRecord } from './services/pulso_service.ts';

export const stateLabels: Record<Classification, { label: string; tone: 'warning' | 'success' | 'neutral' | 'info' }> = {
  'source-unavailable': { label: 'Fuente inaccesible', tone: 'warning' },
  'insufficient-data': { label: 'Información insuficiente', tone: 'neutral' },
  'active-publishing': { label: 'Recorrido activo · Publicación reciente', tone: 'success' },
  'active-publication-stale': { label: 'Recorrido activo · Publicación interrumpida', tone: 'warning' },
  'inactive-finalized': { label: 'Recorrido finalizado con evidencia', tone: 'neutral' },
  'inactive-unconfirmed': { label: 'Recorrido inactivo · Finalización no confirmada', tone: 'neutral' },
  'recovering-pending': { label: 'Recuperación pendiente de confirmación', tone: 'warning' },
  'recovering-confirmed': { label: 'Recuperación confirmada', tone: 'success' },
};
export const incidentLabels: Record<IncidentKind, string> = {
  'tracking-interrupted': 'Seguimiento interrumpido', 'source-unavailable': 'Fuente inaccesible',
};
export const closeLabels: Record<CloseReason, string> = {
  'publications-recovered': 'Publicaciones recuperadas', 'tracking-inactive': 'Recorrido declarado inactivo',
  'source-accessible': 'Fuente accesible de nuevo',
};

export const tripLabels: Record<Classification, { label: string; description: string }> = {
  'active-publishing': { label: 'Seguimiento activo', description: 'El bus está publicando ubicaciones recientes.' },
  'active-publication-stale': { label: 'Seguimiento interrumpido', description: 'El recorrido sigue declarado activo, pero no llegan ubicaciones recientes.' },
  'recovering-pending': { label: 'Seguimiento en recuperación', description: 'Volvieron las publicaciones. PULSO espera confirmar la recuperación.' },
  'recovering-confirmed': { label: 'Recuperación confirmada', description: 'El bus volvió a publicar ubicaciones recientes y el recorrido continúa activo.' },
  'inactive-unconfirmed': { label: 'Bus fuera de recorrido', description: 'No se esperan nuevas ubicaciones.' },
  'inactive-finalized': { label: 'Bus fuera de recorrido', description: 'No se esperan nuevas ubicaciones.' },
  'source-unavailable': { label: 'Estado del recorrido sin confirmar', description: 'PULSO no pudo consultar Firebase en la última revisión.' },
  'insufficient-data': { label: 'Información del recorrido incompleta', description: 'Los datos recibidos no permiten confirmar el estado del seguimiento.' },
};

export function servicePresentation(service: ServiceState | null, old: boolean, queryFailed: boolean) {
  if (service === null) {
    return { label: 'Sin comprobación de servicio', tone: 'neutral' as const, connection: 'Sin datos del servicio' };
  }
  const connection = { ok: 'Consulta correcta', unavailable: 'No se pudo consultar',
    invalid: 'Respuesta inválida de Firebase' }[service.status];
  if (old) return { label: 'Sin revisión reciente', tone: 'warning' as const, connection };
  if (queryFailed) return { label: 'Última revisión guardada', tone: 'warning' as const, connection };
  if (service.status === 'unavailable') return { label: 'Revisión con fallo de conexión', tone: 'warning' as const, connection };
  if (service.status === 'invalid') return { label: 'Revisión con datos inválidos', tone: 'warning' as const, connection };
  return { label: 'Revisión reciente', tone: 'success' as const, connection };
}
const limaDateTime = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const limaClock = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const limaClockShort = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const limaDayMonth = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', day: 'numeric', month: 'short',
});
const limaDayShort = new Intl.DateTimeFormat('es-PE', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const limaWeekdayShort = new Intl.DateTimeFormat('es-PE', { timeZone: 'UTC', weekday: 'short' });
const limaDayLong = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long',
});

export function formatMoment(at: number | null): string {
  if (at === null) return 'Sin información';
  return limaDateTime.format(at);
}
// Formato de 24 horas; la fecha solo aparece cuando el registro no es del día de referencia.
export function formatClock(at: number, seconds = true): string {
  return (seconds ? limaClock : limaClockShort).format(at);
}
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

export const tripDurationLabels = ['Muy corto', 'Corta duración', 'Parcial', 'Prolongado'] as const;
export function tripDurationClass(ms: number) {
  return tripDurationLabels[ms < 300_000 ? 0 : ms < 3_600_000 ? 1 : ms < 21_600_000 ? 2 : 3];
}

const limaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function limaDayKey(at: number): string {
  return limaDate.format(at);
}
export function formatLimaMoment(at: number | null, reference: number, seconds = true): string {
  if (at === null) return 'Sin información';
  const clock = formatClock(at, seconds);
  return limaDate.format(at) === limaDate.format(reference) ? clock : `${limaDayMonth.format(at)} · ${clock}`;
}
function keyDate(dateKey: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12));
}
export function formatDayLabel(dateKey: string): string {
  const label = limaDayLong.format(keyDate(dateKey));
  return label.charAt(0).toUpperCase() + label.slice(1);
}
export function dayParts(dateKey: string) {
  const date = keyDate(dateKey);
  return {
    short: limaDayShort.format(date),
    weekday: limaWeekdayShort.format(date).replace('.', ''),
    full: formatDayLabel(dateKey),
  };
}
function shiftDayKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * 86_400_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}
export const historyPeriods = ['all', 'today', 'last7', 'last30', 'month', 'custom'] as const;
export type HistoryPeriod = typeof historyPeriods[number];
export const historyPeriodLabels: Record<HistoryPeriod, string> = {
  all: 'Todas las fechas', today: 'Hoy', last7: 'Últimos 7 días',
  last30: 'Últimos 30 días', month: 'Este mes', custom: 'Rango personalizado',
};
export function periodRange(period: HistoryPeriod, now: number, customFrom = '', customTo = '') {
  const today = limaDayKey(now);
  if (period === 'all') return { from: '', to: '', invalid: false };
  if (period === 'today') return { from: today, to: today, invalid: false };
  if (period === 'last7') return { from: shiftDayKey(today, -6), to: today, invalid: false };
  if (period === 'last30') return { from: shiftDayKey(today, -29), to: today, invalid: false };
  if (period === 'month') return { from: `${today.slice(0, 7)}-01`, to: today, invalid: false };
  return { from: customFrom, to: customTo, invalid: !!customFrom && !!customTo && customFrom > customTo };
}
export function barRatio(value: number, max: number): number {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(1, value / max);
}

export function tripHistory(trips: TripRecord[], from: string, to: string, classification: string) {
  const days = new Map<string, { date: string; count: number; durationMs: number }>();
  const records = trips.flatMap(trip => {
    const date = limaDate.format(trip.startedAt);
    const label = tripDurationClass(trip.durationMs);
    if ((from && date < from) || (to && date > to) || (classification && label !== classification)) return [];
    const total = days.get(date) ?? { date, count: 0, durationMs: 0 };
    total.count++;
    total.durationMs += trip.durationMs;
    days.set(date, total);
    return [{ ...trip, date, label }];
  });
  return { records, days: [...days.values()].sort((a, b) => b.date.localeCompare(a.date)) };
}
export type TripHistoryRecord = TripRecord & { date: string; label: (typeof tripDurationLabels)[number] };
export function groupTripsByDate(records: TripHistoryRecord[]) {
  const byDate = new Map<string, TripHistoryRecord[]>();
  for (const record of records) {
    const group = byDate.get(record.date);
    if (group) group.push(record);
    else byDate.set(record.date, [record]);
  }
  return [...byDate.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([date, trips]) => ({ date, trips: [...trips].sort((a, b) => b.startedAt - a.startedAt) }));
}
// Solo envejece la comprobación recibida; nunca reclasifica el seguimiento.
export function checkAge(check: LastCheck, receivedAt: number, now: number) {
  const ageMs = check.ageMs + Math.max(0, now - receivedAt);
  return { ageMs, old: check.freshness === 'old' || ageMs > check.staleAfterMs };
}
export function serviceAge(service: ServiceState, receivedAt: number, now: number) {
  const ageMs = service.ageMs + Math.max(0, now - receivedAt);
  return { ageMs, old: ageMs > service.staleAfterMs };
}

export function observedTripDetails(bus: BusData, receivedAt: number, now: number, queryFailed: boolean) {
  const state = bus.observedState;
  const check = bus.lastCheck;
  if (!state || !check) return null;
  if (!state.monitoringActive) return { start: 'No aplica', elapsed: 'No aplica' };
  const start = state.observedTripStartedAt;
  if (start == null) return { start: 'Sin información disponible', elapsed: 'No calculable' };
  const age = checkAge(check, receivedAt, now);
  const savedOnly = queryFailed || age.old || check.sourceStatus !== 'ok' || state.declaredActive !== true;
  // El reloj del servidor ancla la estimación; un dato incierto se limita a la comprobación guardada.
  const until = check.evaluatedAt + (savedOnly ? 0 : age.ageMs);
  const minutes = Math.floor(Math.max(0, until - start) / 60_000);
  const elapsed = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return { start: formatMoment(start), elapsed: `${elapsed}${savedOnly ? ' (hasta la última comprobación guardada)' : ''}` };
}
