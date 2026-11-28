import { evaluateTracking } from '../../src/domain/evaluateTracking.ts';
import { getRtdbMode, isLoopback, readSnapshot, validateTarget } from './firebaseRtdb.ts';
import type { AuthenticationProvider, HttpFetch } from './firebaseRtdb.ts';
import { toTrackingObservation } from './toTrackingObservation.ts';
import {
  BUS_ID_PATTERN, keyForBus, loadOpenIncidentBuses, loadTrackingStates, MemoryError,
  saveServiceCheck, saveTrackingCheck, sourceKeyFor,
} from './trackingStore.ts';
import type { CheckSummary, ServiceCheck } from './trackingStore.ts';
import { handlePulsoRead } from './pulsoRead.ts';
import { ExecutionError, executionMode, validateRemoteConfiguration } from './executionConfig.ts';
import type { ExecutionEnv } from './executionConfig.ts';

export interface Env extends ExecutionEnv {
  FIREBASE_ID_TOKEN?: string;
}

interface Dependencies {
  auth?: AuthenticationProvider;
  fetchImpl?: HttpFetch;
  now?: () => number;
}

export interface TrackingDiagnostic {
  busId: string;
  continuity: 'not-persisted' | 'persisted';
  source: CheckSummary['source'];
  input: CheckSummary['input'];
  evaluation: CheckSummary['evaluation'];
  memory?: Awaited<ReturnType<typeof saveTrackingCheck>>;
}

export interface SnapshotDiagnostic {
  evaluatedAt: number;
  mode?: 'operative-public';
  authentication: 'public-no-token' | 'temporary-id-token';
  service: ServiceCheck;
  buses: TrackingDiagnostic[];
}

function integer(value: string | undefined, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number {
  if (!value || !/^\d+$/.test(value)) throw new Error('Invalid local numeric configuration');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error('Invalid local numeric configuration');
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasInvalidData(value: unknown): boolean {
  if (!isRecord(value)) return true;
  return toTrackingObservation(value, 1).invalidFields.length > 0;
}

export async function readAndEvaluate(env: Env, dependencies: Dependencies = {}): Promise<SnapshotDiagnostic> {
  const remote = executionMode(env) === 'cloudflare';
  if (remote) {
    validateRemoteConfiguration(env);
    if (env.PULSO_SCHEDULE_ENABLED !== 'true') throw new ExecutionError('schedule-disabled');
  } else if (env.PULSO_LOCAL_ONLY !== 'true') throw new Error('Invalid local execution mode');
  const mode = getRtdbMode(env.RTDB_MODE);
  const target = { mode, origin: env.RTDB_ORIGIN ?? '', namespace: env.RTDB_NAMESPACE ?? '' };
  validateTarget(target);
  const config = {
    publicationStaleAfterMs: integer(env.PUBLICATION_STALE_AFTER_MS, 0),
    recoveryConfirmationsRequired: integer(env.RECOVERY_CONFIRMATIONS_REQUIRED, 1),
    maxFutureSkewMs: integer(env.MAX_FUTURE_SKEW_MS, 0),
  };
  const timeout = integer(env.READ_TIMEOUT_MS, 1, 30_000);
  const memoryMode = env.PULSO_MEMORY ?? 'off';
  if (!remote && memoryMode !== 'off' && memoryMode !== 'd1-local') throw new Error('Invalid local memory mode');
  const database = remote || memoryMode === 'd1-local' ? env.PULSO_DB : undefined;
  if (memoryMode === 'd1-local' && !database) throw new MemoryError('memory-unavailable');
  const sourceKey = sourceKeyFor(target);
  // Leer la memoria ANTES del HTTP: una comprobación lenta no debe pisar otra aceptada.
  const states = database ? await loadTrackingStates(database, sourceKey, config) : new Map();
  const openIncidentBuses = database ? await loadOpenIncidentBuses(database, sourceKey) : [];
  const auth = dependencies.auth ?? { getIdToken: async () => env.FIREBASE_ID_TOKEN ?? null };
  const source = await readSnapshot(target, auth, timeout, dependencies.fetchImpl);
  const evaluatedAt = (dependencies.now ?? Date.now)();
  const snapshot = source.status === 'ok' && isRecord(source.data) ? source.data : null;
  const activeBuses = snapshot ? Object.entries(snapshot)
    .filter(([busId, node]) => BUS_ID_PATTERN.test(busId) && isRecord(node) && node.isActive === true)
    .map(([busId]) => busId).sort() : [];
  const invalidBuses = snapshot ? Object.entries(snapshot)
    .filter(([busId, node]) => BUS_ID_PATTERN.test(busId) && hasInvalidData(node))
    .map(([busId]) => busId).sort() : [];
  const invalidBusIds = new Set(invalidBuses);
  // Ruta vacía (null) es una respuesta válida sin recorridos; no equivale a fuente inaccesible.
  const serviceStatus: ServiceCheck['status'] = source.status === 'ok' || source.status === 'missing' ? 'ok'
    : source.error === 'invalid-response' ? 'invalid' : 'unavailable';
  const service: ServiceCheck = { evaluatedAt, status: serviceStatus, activeBuses, invalidBuses };
  const candidates = new Set<string>();
  if (serviceStatus !== 'invalid') {
    for (const busId of activeBuses) candidates.add(busId);
    for (const [busId, state] of states) if (state.monitoringActive && BUS_ID_PATTERN.test(busId)) candidates.add(busId);
    for (const busId of openIncidentBuses) if (BUS_ID_PATTERN.test(busId)) candidates.add(busId);
  }
  const sourceSummary = {
    status: source.status,
    ...(source.error ? { error: source.error } : {}),
    ...(source.httpStatus === undefined ? {} : { httpStatus: source.httpStatus }),
  };
  const buses: TrackingDiagnostic[] = [];
  for (const busId of [...candidates].sort()) {
    const rawNode = snapshot && Object.hasOwn(snapshot, busId) ? snapshot[busId] : null;
    const adapted = toTrackingObservation(!invalidBusIds.has(busId) && isRecord(rawNode) ? rawNode : null, evaluatedAt);
    const observation = serviceStatus === 'unavailable'
      ? { ...adapted.observation, sourceAccess: 'unavailable' as const }
      : adapted.observation;
    const previous = states.get(busId) ?? null;
    const evaluation = evaluateTracking({ observation, previous: previous?.prior ?? null, config });
    // Proyección deliberada: no devolver payloads, coordenadas precisas, tokens ni errores sin filtrar.
    const diagnostic: TrackingDiagnostic = {
      busId, continuity: 'not-persisted',
      source: sourceSummary,
      input: {
        isActive: observation.current.isActive ?? null,
        publicationTimestamp: observation.current.timestamp ?? null,
        presentFields: adapted.presentFields, missingFields: adapted.missingFields, invalidFields: adapted.invalidFields,
      },
      evaluation: {
        classification: evaluation.classification, publication: evaluation.publication,
        gpsMeasurement: evaluation.gpsMeasurement, coordinates: evaluation.coordinates,
        finalization: evaluation.finalization, reasons: evaluation.reasons,
        recoveryState: evaluation.recoveryState, recoveryValidObservations: evaluation.recoveryValidObservations,
      },
    };
    if (!database) { buses.push(diagnostic); continue; }
    const memory = await saveTrackingCheck(database, keyForBus(target, busId), previous, evaluatedAt, config, evaluation, {
      source: diagnostic.source, input: diagnostic.input, evaluation: diagnostic.evaluation,
    });
    buses.push({ ...diagnostic, continuity: 'persisted', memory });
  }
  if (database) await saveServiceCheck(database, sourceKey, service);
  return {
    evaluatedAt, ...(mode === 'operative-public' ? { mode } : {}),
    authentication: mode === 'operative-public' ? 'public-no-token' : 'temporary-id-token',
    service, buses,
  };
}

export async function runScheduledCheck(env: Env, dependencies: Dependencies = {}): Promise<SnapshotDiagnostic> {
  // Sin memoria no se pueden conservar vigilancia, recuperación ni incidentes entre minutos.
  if (executionMode(env) === 'local' && env.PULSO_MEMORY !== 'd1-local') {
    throw new MemoryError('memory-unavailable');
  }
  return readAndEvaluate(env, dependencies);
}

function json(body: unknown, status = 200, cors?: HeadersInit): Response {
  const headers = new Headers({
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  });
  new Headers(cors).forEach((value, key) => headers.set(key, value));
  return status === 204 ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/pulso') {
      const result = await handlePulsoRead(request, env);
      return json(result.body, result.status, result.headers);
    }
    if ((env.PULSO_EXECUTION !== undefined && env.PULSO_EXECUTION !== 'local') ||
      env.PULSO_LOCAL_ONLY !== 'true' || url.protocol !== 'http:' || !isLoopback(url.hostname) ||
      request.headers.get('X-Pulso-Local') !== '1' ||
      (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) ||
      request.headers.get('Sec-Fetch-Site') === 'cross-site') return json({ error: 'local-only' }, 403);
    if (url.pathname !== '/evaluate') return json({ error: 'not-found' }, 404);
    if (request.method !== 'GET') return json({ error: 'method-not-allowed' }, 405);
    if (url.search) return json({ error: 'query-not-allowed' }, 400);
    try {
      const result = await readAndEvaluate(env);
      return json(result, result.service.status === 'ok' ? 200 : 503);
    } catch (error) {
      if (error instanceof MemoryError) return json({ error: error.code }, error.code === 'memory-conflict' ? 409 : 503);
      return json({ error: 'invalid-local-configuration' }, 400);
    }
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    try {
      console.log(JSON.stringify(await runScheduledCheck(env)));
    } catch (error) {
      if (error instanceof ExecutionError && error.message === 'schedule-disabled') {
        console.log(JSON.stringify({ status: 'schedule-disabled' }));
        return;
      }
      const code = error instanceof MemoryError ? error.code :
        error instanceof ExecutionError ? error.message : 'invalid-local-configuration';
      console.error(JSON.stringify({ error: code }));
      // Distinguir una ejecución fallida de una caída de fuente guardada correctamente.
      throw new Error(code);
    }
  },
};
