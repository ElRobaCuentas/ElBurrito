import type { PriorTrackingState, TrackingEvaluation, TrackingEvaluationConfig } from '../../src/domain/evaluateTracking.ts';
import type { ReadResult, RtdbTarget } from './firebaseRtdb.ts';
import { incidentStatements } from './trackingIncidents.ts';
import { tripStatements } from './trackingTrips.ts';

type MemoryErrorCode = 'memory-unavailable' | 'memory-read-failed' | 'memory-write-failed' |
  'memory-state-invalid' | 'memory-state-incompatible' | 'memory-conflict';
export class MemoryError extends Error {
  readonly code: MemoryErrorCode;
  constructor(code: MemoryErrorCode) { super(code); this.name = 'MemoryError'; this.code = code; }
}

interface TrackingKey { sourceKey: string; busId: string }
export interface TrackingSnapshot {
  revision: number;
  lastCheckId: string;
  evaluatedAt: number;
  lastFreshSeenAt: number | null;
  monitoringActive: boolean;
  observedTripStartedAt: number | null;
  prior: PriorTrackingState;
}
export interface CheckSummary {
  source: Pick<ReadResult, 'status' | 'error' | 'httpStatus'>;
  input: {
    isActive: boolean | null; publicationTimestamp: number | null;
    presentFields: readonly string[]; missingFields: readonly string[]; invalidFields: readonly string[];
  };
  evaluation: Pick<TrackingEvaluation, 'classification' | 'publication' | 'gpsMeasurement' | 'coordinates' |
    'finalization' | 'reasons' | 'recoveryState' | 'recoveryValidObservations'>;
}

const STATE_VERSION = 1;
const RETENTION_MS = 7 * 86_400_000;
const priorKeys = [
  'tripSessionId', 'publicationInterrupted', 'interruptionFirstObservedAt', 'recoveryState',
  'recoveryValidObservations', 'lastRecoveryPublicationTimestamp', 'lastGpsFixId',
  'lastGpsFixTimestamp', 'lastLatitude', 'lastLongitude',
] as const;

export function sourceKeyFor(target: RtdbTarget): string {
  return JSON.stringify([target.mode ?? 'local-authenticated', new URL(target.origin).origin, target.namespace]);
}
export function keyForBus(target: RtdbTarget, busId: string): TrackingKey {
  return { sourceKey: sourceKeyFor(target), busId };
}
function configJson(config: TrackingEvaluationConfig): string {
  return JSON.stringify({
    publicationStaleAfterMs: config.publicationStaleAfterMs,
    recoveryConfirmationsRequired: config.recoveryConfirmationsRequired,
    maxFutureSkewMs: config.maxFutureSkewMs,
  });
}
function priorProjection(evaluation: TrackingEvaluation): PriorTrackingState {
  return {
    tripSessionId: evaluation.tripSessionId, publicationInterrupted: evaluation.publicationInterrupted,
    interruptionFirstObservedAt: evaluation.interruptionFirstObservedAt, recoveryState: evaluation.recoveryState,
    recoveryValidObservations: evaluation.recoveryValidObservations,
    lastRecoveryPublicationTimestamp: evaluation.lastRecoveryPublicationTimestamp,
    lastGpsFixId: evaluation.lastGpsFixId, lastGpsFixTimestamp: evaluation.lastGpsFixTimestamp,
    lastLatitude: evaluation.lastLatitude, lastLongitude: evaluation.lastLongitude,
  };
}
const nullableNumber = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));
const nullableTimestamp = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value) && value > 0);
const nullableId = (value: unknown) => value === null || (typeof value === 'string' && value.trim().length > 0);

function decodePrior(text: unknown): PriorTrackingState {
  if (typeof text !== 'string') throw new MemoryError('memory-state-invalid');
  const state = JSON.parse(text) as Record<string, unknown> | null;
  if (!state || Array.isArray(state) || Object.keys(state).length !== priorKeys.length ||
    !priorKeys.every(key => Object.hasOwn(state, key)) ||
    !nullableId(state.tripSessionId) || typeof state.publicationInterrupted !== 'boolean' ||
    !nullableTimestamp(state.interruptionFirstObservedAt) ||
    typeof state.recoveryState !== 'string' || !['none', 'pending', 'confirmed'].includes(state.recoveryState) ||
    !Number.isSafeInteger(state.recoveryValidObservations) || Number(state.recoveryValidObservations) < 0 ||
    !nullableTimestamp(state.lastRecoveryPublicationTimestamp) || !nullableId(state.lastGpsFixId) ||
    !nullableTimestamp(state.lastGpsFixTimestamp) || !nullableNumber(state.lastLatitude) || !nullableNumber(state.lastLongitude)) {
    throw new MemoryError('memory-state-invalid');
  }
  return state as unknown as PriorTrackingState;
}

function decodeTrackingRow(row: Record<string, unknown>, config: TrackingEvaluationConfig): TrackingSnapshot {
  try {
    if (row.state_version !== STATE_VERSION || row.config_json !== configJson(config)) throw new MemoryError('memory-state-incompatible');
    if (!Number.isSafeInteger(row.revision) || Number(row.revision) < 1 ||
      !Number.isSafeInteger(row.evaluated_at) || Number(row.evaluated_at) <= 0 ||
      !nullableTimestamp(row.last_fresh_seen_at) || typeof row.last_check_id !== 'string' || !row.last_check_id ||
      (row.monitoring_active !== 0 && row.monitoring_active !== 1) ||
      !(row.observed_trip_started_at === null || (Number.isSafeInteger(row.observed_trip_started_at) &&
        Number(row.observed_trip_started_at) > 0 && Number(row.observed_trip_started_at) <= Number(row.evaluated_at))) ||
      (row.monitoring_active === 0 && row.observed_trip_started_at !== null)) {
      throw new MemoryError('memory-state-invalid');
    }
    return {
      revision: Number(row.revision), lastCheckId: row.last_check_id, evaluatedAt: Number(row.evaluated_at),
      lastFreshSeenAt: row.last_fresh_seen_at as number | null, prior: decodePrior(row.prior_state_json),
      monitoringActive: row.monitoring_active === 1,
      observedTripStartedAt: row.observed_trip_started_at as number | null,
    };
  } catch (error) {
    if (error instanceof MemoryError) throw error;
    throw new MemoryError('memory-state-invalid');
  }
}

export async function loadTrackingState(db: D1Database, key: TrackingKey, config: TrackingEvaluationConfig): Promise<TrackingSnapshot | null> {
  let row: Record<string, unknown> | null;
  try {
    row = await db.prepare('SELECT * FROM tracking_state WHERE source_key = ? AND bus_id = ?').bind(key.sourceKey, key.busId).first();
  } catch { throw new MemoryError('memory-read-failed'); }
  if (row === null) return null;
  return decodeTrackingRow(row, config);
}

export async function loadTrackingStates(db: D1Database, sourceKey: string, config: TrackingEvaluationConfig): Promise<Map<string, TrackingSnapshot>> {
  let rows: Record<string, unknown>[];
  try {
    rows = (await db.prepare('SELECT * FROM tracking_state WHERE source_key = ?').bind(sourceKey).all()).results;
  } catch { throw new MemoryError('memory-read-failed'); }
  const states = new Map<string, TrackingSnapshot>();
  for (const row of rows) {
    if (typeof row.bus_id !== 'string' || !row.bus_id || states.has(row.bus_id)) throw new MemoryError('memory-state-invalid');
    states.set(row.bus_id, decodeTrackingRow(row, config));
  }
  return states;
}

export async function loadOpenIncidentBuses(db: D1Database, sourceKey: string): Promise<string[]> {
  let rows: Record<string, unknown>[];
  try {
    rows = (await db.prepare('SELECT DISTINCT bus_id FROM tracking_incidents WHERE source_key = ? AND closed_at IS NULL')
      .bind(sourceKey).all()).results;
  } catch { throw new MemoryError('memory-read-failed'); }
  return rows.map(row => {
    if (typeof row.bus_id !== 'string' || !row.bus_id) throw new MemoryError('memory-state-invalid');
    return row.bus_id;
  });
}

export interface ServiceCheck {
  evaluatedAt: number;
  status: 'ok' | 'unavailable' | 'invalid';
  activeBuses: string[];
  invalidBuses: string[];
}

export const BUS_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function decodeBusList(value: unknown): string[] {
  if (typeof value !== 'string') throw new MemoryError('memory-state-invalid');
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new MemoryError('memory-state-invalid'); }
  if (!Array.isArray(parsed) || parsed.length > 500) throw new MemoryError('memory-state-invalid');
  const seen = new Set<string>();
  for (const item of parsed) {
    if (typeof item !== 'string' || !BUS_ID_PATTERN.test(item) || seen.has(item)) throw new MemoryError('memory-state-invalid');
    seen.add(item);
  }
  return parsed as string[];
}

export function decodeServiceCheck(row: Record<string, unknown>): ServiceCheck {
  if (!Number.isSafeInteger(row.evaluated_at) || Number(row.evaluated_at) <= 0 ||
    !['ok', 'unavailable', 'invalid'].includes(String(row.source_status))) throw new MemoryError('memory-state-invalid');
  return {
    evaluatedAt: Number(row.evaluated_at),
    status: row.source_status as ServiceCheck['status'],
    activeBuses: decodeBusList(row.active_buses_json),
    invalidBuses: decodeBusList(row.invalid_buses_json),
  };
}

export async function loadServiceCheck(db: D1Database, sourceKey: string): Promise<ServiceCheck | null> {
  let row: Record<string, unknown> | null;
  try {
    row = await db.prepare('SELECT evaluated_at, source_status, active_buses_json, invalid_buses_json FROM service_checks WHERE source_key = ?')
      .bind(sourceKey).first();
  } catch { throw new MemoryError('memory-read-failed'); }
  if (row === null) return null;
  return decodeServiceCheck(row);
}

export async function saveServiceCheck(db: D1Database, sourceKey: string, check: ServiceCheck): Promise<void> {
  if (!Number.isSafeInteger(check.evaluatedAt) || check.evaluatedAt <= 0) throw new MemoryError('memory-state-invalid');
  try {
    await db.prepare(`INSERT INTO service_checks (source_key, evaluated_at, source_status, active_buses_json, invalid_buses_json)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT (source_key) DO UPDATE SET evaluated_at = excluded.evaluated_at,
        source_status = excluded.source_status, active_buses_json = excluded.active_buses_json,
        invalid_buses_json = excluded.invalid_buses_json
        WHERE excluded.evaluated_at >= service_checks.evaluated_at`)
      .bind(sourceKey, check.evaluatedAt, check.status, JSON.stringify(check.activeBuses), JSON.stringify(check.invalidBuses)).run();
  } catch { throw new MemoryError('memory-write-failed'); }
}

export async function saveTrackingCheck(
  db: D1Database, key: TrackingKey, previous: TrackingSnapshot | null,
  evaluatedAt: number, config: TrackingEvaluationConfig, evaluation: TrackingEvaluation, summary: CheckSummary,
): Promise<{ revision: number; checkId: string; reusedPrevious: boolean }> {
  const revision = (previous?.revision ?? 0) + 1;
  if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(evaluatedAt) || evaluatedAt <= 0) throw new MemoryError('memory-state-invalid');
  const checkId = crypto.randomUUID();
  const effectiveConfig = configJson(config);
  const lastFresh = evaluation.publication.state === 'fresh' ? evaluatedAt : previous?.lastFreshSeenAt ?? null;
  // Ausencia de datos o fuente inaccesible no equivale a DETENER.
  const monitoringActive = summary.source.status !== 'unavailable' && summary.input.isActive !== null
    ? summary.input.isActive : previous?.monitoringActive ?? false;
  // Un período ya activo sin inicio conocido no se fecha a partir del despliegue.
  // Fuente inaccesible o declaración ausente conservan el período observado.
  const observedStart = !monitoringActive ? null :
    previous?.monitoringActive ? previous.observedTripStartedAt : evaluatedAt;
  const values = [key.sourceKey, key.busId, revision, checkId, evaluatedAt, lastFresh,
    STATE_VERSION, effectiveConfig, evaluation.classification, JSON.stringify(priorProjection(evaluation)), Number(monitoringActive), observedStart];
  try {
    const stateWrite = previous === null
      ? db.prepare(`INSERT INTO tracking_state
          (source_key, bus_id, revision, last_check_id, evaluated_at, last_fresh_seen_at, state_version, config_json, last_classification, prior_state_json, monitoring_active, observed_trip_started_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (source_key, bus_id) DO NOTHING`).bind(...values)
      : db.prepare(`UPDATE tracking_state SET revision = ?, last_check_id = ?, evaluated_at = ?, last_fresh_seen_at = ?,
          state_version = ?, config_json = ?, last_classification = ?, prior_state_json = ?, monitoring_active = ?, observed_trip_started_at = ?
          WHERE source_key = ? AND bus_id = ? AND revision = ? AND last_check_id = ?
          AND state_version = ? AND config_json = ? AND evaluated_at <= ?`).bind(
          ...values.slice(2), key.sourceKey, key.busId, previous.revision, previous.lastCheckId,
          STATE_VERSION, effectiveConfig, evaluatedAt);
    // changes() corresponde a la sentencia anterior dentro de este batch transaccional.
    // Un CAS perdedor no puede insertar historial ni ejecutar la retención.
    const historyWrite = db.prepare(`INSERT INTO tracking_observations
        (check_id, source_key, bus_id, revision, evaluated_at, source_status, source_error, declared_active, publication_timestamp, summary_json, config_json)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1 AND EXISTS (
          SELECT 1 FROM tracking_state WHERE source_key = ? AND bus_id = ? AND last_check_id = ? AND revision = ?)`)
      .bind(checkId, key.sourceKey, key.busId, revision, evaluatedAt, summary.source.status, summary.source.error ?? null,
        summary.input.isActive === null ? null : Number(summary.input.isActive), summary.input.publicationTimestamp,
        JSON.stringify(summary), effectiveConfig, key.sourceKey, key.busId, checkId, revision);
    const prune = db.prepare(`DELETE FROM tracking_observations WHERE changes() = 1 AND source_key = ? AND bus_id = ?
        AND evaluated_at < ? AND check_id <> ? AND EXISTS (
          SELECT 1 FROM tracking_state WHERE source_key = ? AND bus_id = ? AND last_check_id = ? AND revision = ?)`)
      .bind(key.sourceKey, key.busId, evaluatedAt - RETENTION_MS, checkId, key.sourceKey, key.busId, checkId, revision);
    const incidents = incidentStatements(db, key.sourceKey, key.busId, checkId, evaluatedAt, monitoringActive, evaluation, summary);
    const trips = tripStatements(db, key.sourceKey, key.busId, checkId, evaluatedAt, previous, observedStart,
      summary.source.status === 'ok' && summary.input.isActive === false);
    const results = await db.batch([stateWrite, historyWrite, prune, ...incidents, ...trips]);
    if (results[0].meta.changes !== 1 || results[1].meta.changes !== 1) throw new MemoryError('memory-conflict');
    return { revision, checkId, reusedPrevious: previous !== null };
  } catch (error) {
    if (error instanceof MemoryError) throw error;
    // No exponer SQL, parámetros ni mensajes originales del motor.
    throw new MemoryError('memory-write-failed');
  }
}
