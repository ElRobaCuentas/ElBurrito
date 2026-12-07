import type { CollectorState, CronoStatus, ExecutionMode, HistoryClosure, RunFailure,
  StopResult, StreamState, ValidationStatus } from './services/crono_service.ts';

export type Tone = 'info' | 'warning' | 'success' | 'neutral';

export const modeLabels: Record<ExecutionMode, string> = {
  operativo: 'Operativo',
  experimental: 'Experimental',
};

export const collectorPresentation: Record<CollectorState, {
  label: string; tone: Tone; description: string;
}> = {
  idle: { label: 'En espera', tone: 'neutral', description: 'No hay una ejecución activa.' },
  starting: { label: 'Iniciando', tone: 'info', description: 'Preparando la sesión y la conexión.' },
  running: { label: 'Recolectando', tone: 'success', description: 'Recibiendo telemetría del origen.' },
  stopping: { label: 'Deteniendo', tone: 'warning', description: 'Cerrando la sesión y la conexión.' },
  failed: { label: 'Con fallo', tone: 'warning', description: 'La última ejecución terminó con un fallo.' },
};

export const streamPresentation: Record<StreamState, { label: string; tone: Tone }> = {
  disconnected: { label: 'Desconectado', tone: 'neutral' },
  connecting: { label: 'Conectando', tone: 'info' },
  synchronizing: { label: 'Sincronizando', tone: 'info' },
  connected: { label: 'Conectado', tone: 'success' },
  reconnecting: { label: 'Reconectando', tone: 'warning' },
  closing: { label: 'Cerrando', tone: 'warning' },
  failed: { label: 'Con error', tone: 'warning' },
};

export const closurePresentation: Record<HistoryClosure, {
  label: string; tone: Tone; note: string;
}> = {
  not_created: { label: 'Sin sesión creada', tone: 'neutral',
    note: 'La ejecución no llegó a crear una sesión.' },
  open: { label: 'Abierta', tone: 'info', note: 'La sesión sigue abierta.' },
  confirmed: { label: 'Cierre confirmado', tone: 'success',
    note: 'La sesión se cerró con evidencia positiva.' },
  unconfirmed: { label: 'Cierre no confirmado', tone: 'warning',
    note: 'No hay evidencia suficiente de un cierre correcto.' },
  unknown: { label: 'Sin evidencia', tone: 'neutral',
    note: 'El registro no permite confirmar ni negar el cierre.' },
};

export const validationPresentation: Record<ValidationStatus, { label: string; tone: Tone }> = {
  pendiente: { label: 'Pendiente', tone: 'neutral' },
  aceptada: { label: 'Aceptada', tone: 'success' },
  excluida: { label: 'Excluida', tone: 'warning' },
};

export const failureLabels: Record<RunFailure, string> = {
  permission: 'Permiso denegado',
  protocol: 'Error de protocolo',
  connection: 'Error de conexión',
  storage: 'Error de almacenamiento',
  stream_close: 'Cierre de stream fallido',
  lock: 'Bloqueo de colección',
  execution: 'Error de ejecución',
};

export const stoppedReasonLabels: Record<string, string> = {
  stopped: 'Detención solicitada',
  interrupted: 'Interrumpida',
  permission: 'Permiso denegado',
  protocol: 'Error de protocolo',
  connection: 'Error de conexión',
  storage: 'Error de almacenamiento',
  error: 'Error de ejecución',
};

export const stopResultLabels: Record<StopResult, string> = {
  requested: 'Detención solicitada',
  already_stopping: 'La ejecución ya se estaba deteniendo',
  already_closed: 'La ejecución ya estaba cerrada',
};

const messages: Record<string, string> = {
  unavailable: 'No se pudo conectar con la API local de CRONO. Verificá que el servicio esté iniciado y que CENTRAL use el perfil crono-local.',
  timeout: 'La API local de CRONO no respondió a tiempo.',
  cancelled: 'La consulta se canceló.',
  invalid_response: 'La API local devolvió una respuesta que no cumple el contrato esperado.',
  authentication_required: 'La sesión no está disponible. Volvé a iniciar sesión.',
  invalid_token: 'El token de sesión no es válido. Volvé a iniciar sesión.',
  access_denied: 'La sesión no tiene acceso a CRONO.',
  authorization_unavailable: 'No se pudo verificar la sesión con Firebase. Reintentá en unos segundos.',
  origin_denied: 'El origen de CENTRAL no está autorizado por la API local. Abrí el panel en el origen permitido.',
  stale_version: 'La versión de control cambió. Se actualizó el estado; revisá antes de reintentar.',
  busy: 'Ya hay una ejecución activa.',
  external_busy: 'Otro proceso está usando el colector. Cerrá ese proceso antes de iniciar.',
  stale_run: 'La ejecución ya no existe en el supervisor.',
  close_unconfirmed: 'El cierre de la ejecución no está confirmado. No se puede reintentar la detención.',
  service_busy: 'El servicio local está ocupado. Reintentá en unos segundos.',
  history_unavailable: 'No se pudo leer el historial local de CRONO.',
  invalid_request: 'La solicitud no es válida.',
  not_found: 'La ruta solicitada no existe en la API local.',
  method_not_allowed: 'La API local no admite ese método para esta ruta.',
};

export function cronoErrorMessage(code: string): string {
  return messages[code] ?? 'No se pudo completar la operación. Revisá la API local e intentá de nuevo.';
}

export function isActiveCollector(state: CollectorState): boolean {
  return state === 'starting' || state === 'running' || state === 'stopping';
}

export function canStart(status: CronoStatus | null): boolean {
  return status !== null && (status.state === 'idle' || status.state === 'failed') &&
    status.external_busy !== true;
}

export function canStop(status: CronoStatus | null): boolean {
  return status !== null && status.run !== null && isActiveCollector(status.state);
}

export function statusSignature(status: CronoStatus): string {
  const run = status.run;
  return [
    status.state, status.streamState, String(status.external_busy),
    run?.runId ?? '', run?.mode ?? '', run?.sessionId ?? '', run?.endedAt ?? '',
    run?.telemetryInserted ?? '', run?.interruptions ?? '', run?.resumed ?? '',
    run?.validationStatus ?? '', run?.closure ?? '', run?.failure ?? '',
    String(run?.streamCloseFailed ?? ''),
  ].join('|');
}

export function externalBusyPresentation(value: boolean | null): { label: string; tone: Tone } {
  if (value === true) return { label: 'Sí, otro proceso lo usa', tone: 'warning' };
  if (value === false) return { label: 'No detectado', tone: 'success' };
  return { label: 'Sin verificar', tone: 'neutral' };
}

const limaDateTime = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const limaClock = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
});
const limaDayMonth = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', day: 'numeric', month: 'short',
});
const limaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function formatMoment(at: number | null): string {
  return at === null ? 'Sin información' : limaDateTime.format(at);
}

export function formatLimaMoment(at: number | null, reference: number): string {
  if (at === null) return 'Sin información';
  const clock = limaClock.format(at);
  return limaDate.format(at) === limaDate.format(reference) ? clock : `${limaDayMonth.format(at)} · ${clock}`;
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

export function formatCount(value: number | null): string {
  return value === null ? '—' : String(value);
}

export function formatRetry(ms: number | null): string {
  return ms === null ? '—' : formatDuration(ms);
}
