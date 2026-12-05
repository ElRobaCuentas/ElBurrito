import { PulsoApiError, requireAdministrator } from './adminAuthorization.ts';
import { getRtdbMode, isLoopback, validateTarget } from './firebaseRtdb.ts';
import type { HttpFetch } from './firebaseRtdb.ts';
import { BUS_ID_PATTERN, decodeServiceCheck, sourceKeyFor } from './trackingStore.ts';
import { centralOrigin, executionMode, validateRemoteConfiguration } from './executionConfig.ts';
import type { ExecutionEnv } from './executionConfig.ts';

export type PulsoReadEnv = ExecutionEnv;

const classifications = ['source-unavailable', 'insufficient-data', 'active-publishing', 'active-publication-stale',
  'inactive-finalized', 'inactive-unconfirmed', 'recovering-pending', 'recovering-confirmed'];
const kinds = ['tracking-interrupted', 'source-unavailable'];
const closeReasons = ['publications-recovered', 'tracking-inactive', 'source-accessible'];
const timestamp = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
function incident(row: Record<string, unknown>) {
  if (typeof row.incident_id !== 'string' || !kinds.includes(String(row.kind)) ||
    !timestamp(row.opened_at) || !timestamp(row.updated_at) || row.updated_at < row.opened_at ||
    (row.closed_at === null ? row.close_reason !== null || row.duration_ms !== null :
      !timestamp(row.closed_at) || row.closed_at < row.opened_at || !closeReasons.includes(String(row.close_reason)) ||
      row.duration_ms !== row.closed_at - row.opened_at)) throw new Error();
  return {
    id: row.incident_id, kind: row.kind, openedAt: row.opened_at, updatedAt: row.updated_at,
    closedAt: row.closed_at, closeReason: row.close_reason, durationMs: row.duration_ms,
  };
}

function groupIncidents(rows: Record<string, unknown>[]) {
  const grouped = new Map<string, ReturnType<typeof incident>[]>();
  for (const row of rows) {
    if (typeof row.bus_id !== 'string' || !BUS_ID_PATTERN.test(row.bus_id)) throw new Error();
    const list = grouped.get(row.bus_id) ?? [];
    list.push(incident(row));
    grouped.set(row.bus_id, list);
  }
  return grouped;
}

async function readTrips(db: D1Database, sourceKey: string) {
  try {
    const result = await db.prepare(`SELECT t.trip_id, t.bus_id, t.started_at, t.ended_at,
      (SELECT COUNT(*) FROM tracking_incidents i WHERE i.source_key = t.source_key AND i.bus_id = t.bus_id
        AND i.opened_at < t.ended_at
        AND MIN(COALESCE(i.closed_at, t.ended_at), t.ended_at) > MAX(i.opened_at, t.started_at)) AS incident_count
      FROM tracking_trips t WHERE t.source_key = ? AND t.ended_at IS NOT NULL
      ORDER BY t.ended_at DESC, t.trip_id DESC LIMIT 200`).bind(sourceKey).all<Record<string, unknown>>();
    if (!result.success) throw new Error();
    return result.results.map(row => {
      if (typeof row.trip_id !== 'string' || !row.trip_id || typeof row.bus_id !== 'string' ||
        !BUS_ID_PATTERN.test(row.bus_id) || !timestamp(row.started_at) || !timestamp(row.ended_at) ||
        row.ended_at < row.started_at || !Number.isSafeInteger(row.incident_count) || Number(row.incident_count) < 0) throw new Error();
      return { id: row.trip_id, busId: row.bus_id, startedAt: row.started_at, endedAt: row.ended_at,
        durationMs: row.ended_at - row.started_at, incidentCount: Number(row.incident_count) };
    });
  } catch {
    console.warn('pulso-trip-history-unavailable');
    return null;
  }
}

async function readPersisted(env: PulsoReadEnv, now: number) {
  const target = { mode: getRtdbMode(env.RTDB_MODE), origin: env.RTDB_ORIGIN ?? '',
    namespace: env.RTDB_NAMESPACE ?? '' };
  try { validateTarget(target); } catch { throw new PulsoApiError('read-not-configured', 503); }
  const staleAfterMs = Number(env.PUBLICATION_STALE_AFTER_MS);
  const memoryMode = executionMode(env) === 'cloudflare' ? 'd1' : 'd1-local';
  if (env.PULSO_MEMORY !== memoryMode || !env.PULSO_DB || !Number.isSafeInteger(staleAfterMs) || staleAfterMs < 1) {
    throw new PulsoApiError('read-not-configured', 503);
  }
  const sourceKey = sourceKeyFor(target);
  const db = env.PULSO_DB;
  const columns = 'bus_id, incident_id, kind, opened_at, updated_at, closed_at, close_reason, duration_ms';
  try {
    // Solo SELECT en un batch: servicio, estados e incidentes de la misma lectura transaccional.
    const results = await db.batch<Record<string, unknown>>([
      db.prepare(`SELECT s.bus_id, s.last_classification, s.evaluated_at, s.monitoring_active, s.observed_trip_started_at,
        o.check_id, o.evaluated_at AS observation_at, o.source_status, o.declared_active, o.publication_timestamp
        FROM tracking_state s LEFT JOIN tracking_observations o ON o.check_id = s.last_check_id
          AND o.source_key = s.source_key AND o.bus_id = s.bus_id
        WHERE s.source_key = ? ORDER BY s.bus_id`).bind(sourceKey),
      db.prepare(`SELECT ${columns} FROM tracking_incidents WHERE source_key = ? AND closed_at IS NULL
        ORDER BY opened_at DESC, incident_id DESC`).bind(sourceKey),
      db.prepare(`SELECT ${columns} FROM (
          SELECT *, ROW_NUMBER() OVER (PARTITION BY bus_id ORDER BY opened_at DESC, incident_id DESC) AS rn
          FROM tracking_incidents WHERE source_key = ?
         ) WHERE rn <= 20 ORDER BY bus_id, rn`).bind(sourceKey),
      db.prepare(`SELECT evaluated_at, source_status, active_buses_json, invalid_buses_json
        FROM service_checks WHERE source_key = ?`).bind(sourceKey),
    ]);
    if (results.some(result => !result.success)) throw new Error();
    const states = new Map<string, Record<string, unknown>>();
    for (const row of results[0].results) {
      if (typeof row.bus_id !== 'string' || !BUS_ID_PATTERN.test(row.bus_id) || states.has(row.bus_id)) throw new Error();
      states.set(row.bus_id, row);
    }
    const openByBus = groupIncidents(results[1].results);
    const recentByBus = groupIncidents(results[2].results);
    const serviceRow = results[3].results[0];
    const service = serviceRow ? decodeServiceCheck(serviceRow) : null;
    const busIds = new Set<string>([
      ...states.keys(), ...openByBus.keys(), ...recentByBus.keys(),
      ...(service?.activeBuses ?? []), ...(service?.invalidBuses ?? []),
    ]);
    const buses = [...busIds].sort().map(busId => {
      const row = states.get(busId);
      const activeIncidents = openByBus.get(busId) ?? [];
      const recentIncidents = recentByBus.get(busId) ?? [];
      if (!row) return { busId, observedState: null, lastCheck: null, activeIncidents, recentIncidents };
      if (!classifications.includes(String(row.last_classification)) || !timestamp(row.evaluated_at) ||
        row.observation_at !== row.evaluated_at || typeof row.check_id !== 'string' ||
        (row.monitoring_active !== 0 && row.monitoring_active !== 1) ||
        !(row.observed_trip_started_at === null || (timestamp(row.observed_trip_started_at) && row.observed_trip_started_at <= row.evaluated_at)) ||
        (row.monitoring_active === 0 && row.observed_trip_started_at !== null) ||
        !['ok', 'missing', 'unavailable'].includes(String(row.source_status)) ||
        (row.declared_active !== null && row.declared_active !== 0 && row.declared_active !== 1) ||
        (row.publication_timestamp !== null && (typeof row.publication_timestamp !== 'number' || !Number.isFinite(row.publication_timestamp)))) throw new Error();
      const ageMs = Math.max(0, now - row.evaluated_at);
      return {
        busId,
        observedState: {
          classification: row.last_classification, monitoringActive: row.monitoring_active === 1,
          observedTripStartedAt: row.observed_trip_started_at,
          declaredActive: row.declared_active === null ? null : row.declared_active === 1,
          publicationTimestamp: timestamp(row.publication_timestamp) ? row.publication_timestamp : null,
        },
        // La antigüedad es de la comprobación guardada; no se vuelve a evaluar el tracking.
        lastCheck: { evaluatedAt: row.evaluated_at, sourceStatus: row.source_status, ageMs,
          freshness: ageMs > staleAfterMs ? 'old' : 'recent', staleAfterMs },
        activeIncidents, recentIncidents,
      };
    });
    const activeIncidents = buses.flatMap(bus => bus.activeIncidents.map(item => ({ busId: bus.busId, ...item })))
      .sort((a, b) => b.openedAt - a.openedAt || b.id.localeCompare(a.id));
    const recentIncidents = buses.flatMap(bus => bus.recentIncidents.map(item => ({ busId: bus.busId, ...item })))
      .sort((a, b) => b.openedAt - a.openedAt || b.id.localeCompare(a.id)).slice(0, 20);
    return {
      service: service ? { ...service, ageMs: Math.max(0, now - service.evaluatedAt), staleAfterMs } : null,
      buses, activeIncidents, recentIncidents, trips: await readTrips(db, sourceKey),
    };
  } catch { throw new PulsoApiError('read-failed', 503); }
}

export async function handlePulsoRead(
  request: Request, env: PulsoReadEnv, dependencies: { fetchImpl?: HttpFetch; now?: () => number } = {},
): Promise<{ body: unknown; status: number; headers?: Record<string, string> }> {
  const url = new URL(request.url);
  let headers: Record<string, string> | undefined;
  const result = (body: unknown, status: number) => ({ body, status, ...(headers ? { headers } : {}) });
  try {
    if (executionMode(env) === 'cloudflare') {
      const allowed = centralOrigin(env);
      const origin = request.headers.get('Origin');
      if (url.protocol !== 'https:' || isLoopback(url.hostname)) return result({ error: 'remote-only' }, 403);
      if (origin !== null && origin !== allowed) return result({ error: 'access-denied' }, 403);
      if (origin === allowed) headers = { 'Access-Control-Allow-Origin': allowed, Vary: 'Origin' };
      validateRemoteConfiguration(env);
      if (url.search) return result({ error: 'query-not-allowed' }, 400);
      if (request.method === 'OPTIONS') {
        if (origin !== allowed || request.headers.get('Access-Control-Request-Method') !== 'GET' ||
          request.headers.get('Access-Control-Request-Headers')?.trim().toLowerCase() !== 'authorization') {
          return result({ error: 'access-denied' }, 403);
        }
        return { body: null, status: 204, headers: { ...headers,
          'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'Authorization' } };
      }
    } else if (env.PULSO_LOCAL_ONLY !== 'true' || url.protocol !== 'http:' || !isLoopback(url.hostname) ||
      (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) ||
      request.headers.get('Sec-Fetch-Site') === 'cross-site') return result({ error: 'local-only' }, 403);
    if (request.method !== 'GET') return result({ error: 'method-not-allowed' }, 405);
    if (url.search) return result({ error: 'query-not-allowed' }, 400);
    await requireAdministrator(request, env, dependencies.fetchImpl, (dependencies.now ?? Date.now)());
    return result(await readPersisted(env, (dependencies.now ?? Date.now)()), 200);
  } catch (error) {
    return result({ error: error instanceof PulsoApiError ? error.message : 'read-not-configured' },
      error instanceof PulsoApiError ? error.status : 503);
  }
}
