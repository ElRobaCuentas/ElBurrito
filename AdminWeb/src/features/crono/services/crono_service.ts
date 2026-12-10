import { readCronoApiUrl } from '../../../shared/config/env.ts';

export const executionModes = ['operativo', 'experimental'] as const;
export type ExecutionMode = typeof executionModes[number];

export const collectorStates = ['idle', 'starting', 'running', 'stopping', 'failed'] as const;
export type CollectorState = typeof collectorStates[number];

export const streamStates = ['disconnected', 'connecting', 'synchronizing', 'connected',
  'reconnecting', 'closing', 'failed'] as const;
export type StreamState = typeof streamStates[number];

export const liveClosures = ['not_created', 'open', 'confirmed', 'unconfirmed'] as const;
export type LiveClosure = typeof liveClosures[number];

export const historyClosures = [...liveClosures, 'unknown'] as const;
export type HistoryClosure = typeof historyClosures[number];

export const validationStatuses = ['pendiente', 'aceptada', 'excluida'] as const;
export type ValidationStatus = typeof validationStatuses[number];

export const runFailures = ['permission', 'protocol', 'connection', 'storage',
  'stream_close', 'lock', 'execution'] as const;
export type RunFailure = typeof runFailures[number];

export const stopResults = ['requested', 'already_stopping', 'already_closed'] as const;
export type StopResult = typeof stopResults[number];

export const stoppedReasons = ['stopped', 'interrupted', 'permission', 'protocol',
  'connection', 'storage', 'error'] as const;
export type StoppedReason = typeof stoppedReasons[number];

export interface CronoRun {
  runId: string;
  mode: ExecutionMode;
  sessionId: string | null;
  startedAt: number | null;
  endedAt: number | null;
  durationMs: number | null;
  telemetryInserted: number | null;
  interruptions: number | null;
  resumed: number | null;
  retryInMs: number | null;
  validationStatus: ValidationStatus | null;
  closure: LiveClosure;
  failure: RunFailure | null;
  streamCloseFailed: boolean;
}

export interface CronoStatus {
  controlVersion: string;
  sampledAt: number;
  state: CollectorState;
  streamState: StreamState;
  external_busy: boolean | null;
  run: CronoRun | null;
}

export interface CronoHistorySession {
  sessionId: string;
  mode: ExecutionMode;
  startedAt: number;
  endedAt: number | null;
  durationMs: number | null;
  validationStatus: ValidationStatus;
  telemetryInserted: number;
  interruptions: number;
  resumed: number;
  closure: HistoryClosure;
  stoppedReason: StoppedReason | null;
  streamCloseFailed: boolean;
}

export interface CronoHistory {
  mode: ExecutionMode;
  database: 'available' | 'missing';
  sessions: CronoHistorySession[];
}

export interface CronoStopResponse {
  runId: string;
  result: StopResult;
}

export class CronoApiError extends Error {
  readonly code: string;

  constructor(code: string) {
    super('No se pudo completar la operación de CRONO.');
    this.name = 'CronoApiError';
    this.code = code;
  }

  get denied(): boolean {
    return this.code === 'authentication_required' || this.code === 'invalid_token' ||
      this.code === 'access_denied';
  }
}

export function toCronoApiError(error: unknown): CronoApiError {
  return error instanceof CronoApiError ? error : new CronoApiError('unavailable');
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
const sessionIdentifier = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;
const time = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value);

function invalid(): never {
  throw new CronoApiError('invalid_response');
}

function validRun(value: unknown): value is CronoRun {
  if (!record(value) || !identifier(value.runId) || !oneOf(executionModes, value.mode) ||
    !(value.sessionId === null || sessionIdentifier(value.sessionId))) return false;
  let startedAt: number | null = null;
  if (value.startedAt !== null) {
    if (!time(value.startedAt)) return false;
    startedAt = value.startedAt;
  }
  let endedAt: number | null = null;
  if (value.endedAt !== null) {
    if (!time(value.endedAt)) return false;
    endedAt = value.endedAt;
  }
  if (startedAt !== null && endedAt !== null && endedAt < startedAt) return false;
  return (value.durationMs === null || count(value.durationMs)) &&
    (value.telemetryInserted === null || count(value.telemetryInserted)) &&
    (value.interruptions === null || count(value.interruptions)) &&
    (value.resumed === null || count(value.resumed)) &&
    (value.retryInMs === null || count(value.retryInMs)) &&
    (value.validationStatus === null || oneOf(validationStatuses, value.validationStatus)) &&
    oneOf(liveClosures, value.closure) &&
    (value.failure === null || oneOf(runFailures, value.failure)) &&
    typeof value.streamCloseFailed === 'boolean';
}

export function parseCronoStatus(value: unknown): CronoStatus {
  if (!record(value) || !identifier(value.controlVersion) || !time(value.sampledAt) ||
    !oneOf(collectorStates, value.state) || !oneOf(streamStates, value.streamState) ||
    !(value.external_busy === null || typeof value.external_busy === 'boolean') ||
    !(value.run === null || validRun(value.run))) invalid();
  return value as unknown as CronoStatus;
}

function validHistorySession(value: unknown, mode: ExecutionMode): value is CronoHistorySession {
  if (!record(value) || !sessionIdentifier(value.sessionId) || value.mode !== mode) return false;
  const startedAt = value.startedAt;
  if (!time(startedAt)) return false;
  const endedAt = value.endedAt;
  let expectedDuration: number | null;
  if (endedAt === null) {
    expectedDuration = null;
  } else {
    if (!time(endedAt) || endedAt < startedAt) return false;
    expectedDuration = endedAt - startedAt;
  }
  return value.durationMs === expectedDuration &&
    oneOf(validationStatuses, value.validationStatus) &&
    count(value.telemetryInserted) && count(value.interruptions) && count(value.resumed) &&
    oneOf(historyClosures, value.closure) &&
    (value.stoppedReason === null || oneOf(stoppedReasons, value.stoppedReason)) &&
    typeof value.streamCloseFailed === 'boolean';
}

export function parseCronoHistory(value: unknown, expectedMode?: ExecutionMode): CronoHistory {
  if (!record(value) || !oneOf(executionModes, value.mode) ||
    (expectedMode !== undefined && value.mode !== expectedMode) ||
    !oneOf(['available', 'missing'] as const, value.database) ||
    !Array.isArray(value.sessions) || value.sessions.length > 50) invalid();
  const sessions = value.sessions as unknown[];
  if (!sessions.every(session => validHistorySession(session, value.mode as ExecutionMode)) ||
    new Set(sessions.map(session => (session as CronoHistorySession).sessionId)).size !== sessions.length) invalid();
  return value as unknown as CronoHistory;
}

export function parseCronoStop(value: unknown): CronoStopResponse {
  if (!record(value) || !identifier(value.runId) || !oneOf(stopResults, value.result)) invalid();
  return value as unknown as CronoStopResponse;
}

type RequestOptions = {
  method: 'GET' | 'POST';
  body?: Record<string, unknown>;
  apiUrl?: string | null;
  fetchImpl?: typeof fetch;
};

async function requestJson(
  path: string,
  { method, body, apiUrl, fetchImpl = fetch }: RequestOptions,
  getToken: () => Promise<string | null>,
  signal: AbortSignal,
): Promise<unknown> {
  const base = apiUrl === undefined ? readCronoApiUrl() : apiUrl;
  if (base === null) throw new CronoApiError('unavailable');
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  let onAbort: () => void = () => {};
  try {
    bounded.throwIfAborted();
    return await Promise.race([
      (async () => {
        const token = await getToken();
        bounded.throwIfAborted();
        if (!token) throw new CronoApiError('authentication_required');
        const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const response = await fetchImpl(`${base.replace(/\/$/, '')}${path}`, {
          method,
          headers,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          cache: 'no-store',
          redirect: 'error',
          credentials: 'omit',
          signal: bounded,
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const code = record(payload) && typeof payload.error === 'string'
            ? payload.error : response.status === 401 ? 'authentication_required'
              : response.status === 403 ? 'access_denied' : `http_${response.status}`;
          throw new CronoApiError(code);
        }
        if (payload === null) throw new CronoApiError('invalid_response');
        return payload;
      })(),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(new CronoApiError(signal.aborted ? 'cancelled' : 'timeout'));
        bounded.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } catch (error) {
    if (error instanceof CronoApiError) throw error;
    throw new CronoApiError(signal.aborted ? 'cancelled'
      : bounded.aborted ? 'timeout' : 'unavailable');
  } finally {
    bounded.removeEventListener('abort', onAbort);
  }
}

export async function getCronoStatus(
  getToken: () => Promise<string | null>, signal: AbortSignal,
  fetchImpl: typeof fetch = fetch, apiUrl?: string | null,
): Promise<CronoStatus> {
  return parseCronoStatus(await requestJson('/status',
    { method: 'GET', fetchImpl, apiUrl }, getToken, signal));
}

export async function getCronoHistory(
  mode: ExecutionMode, getToken: () => Promise<string | null>, signal: AbortSignal,
  fetchImpl: typeof fetch = fetch, apiUrl?: string | null,
): Promise<CronoHistory> {
  const query = `?mode=${encodeURIComponent(mode)}&limit=20`;
  return parseCronoHistory(await requestJson(`/sessions${query}`,
    { method: 'GET', fetchImpl, apiUrl }, getToken, signal), mode);
}

export async function startCronoRun(
  mode: ExecutionMode, expectedControlVersion: string,
  getToken: () => Promise<string | null>, signal: AbortSignal,
  fetchImpl: typeof fetch = fetch, apiUrl?: string | null,
): Promise<CronoStatus> {
  if (!identifier(expectedControlVersion)) throw new CronoApiError('invalid_request');
  return parseCronoStatus(await requestJson('/runs',
    { method: 'POST', body: { mode, expectedControlVersion }, fetchImpl, apiUrl }, getToken, signal));
}

export async function stopCronoRun(
  runId: string, getToken: () => Promise<string | null>, signal: AbortSignal,
  fetchImpl: typeof fetch = fetch, apiUrl?: string | null,
): Promise<CronoStopResponse> {
  if (!identifier(runId)) throw new CronoApiError('invalid_request');
  return parseCronoStop(await requestJson(`/runs/${runId}/stop`,
    { method: 'POST', body: {}, fetchImpl, apiUrl }, getToken, signal));
}
