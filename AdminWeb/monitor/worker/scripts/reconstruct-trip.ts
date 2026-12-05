import { randomUUID } from 'node:crypto';

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

// Genera SQL; no abre una base ni ejecuta Wrangler.
export function reconstructionSql(args: string[]): string {
  const [mode, source, bus, timestamp, startCheck, endCheck] = args;
  if (!['preview', 'insert', 'verify'].includes(mode) || args.length !== (mode === 'insert' ? 6 : 4) ||
    !source || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(bus ?? '') ||
    !/^\d+$/.test(timestamp ?? '') || !Number.isSafeInteger(Number(timestamp)) || Number(timestamp) <= 0 ||
    (mode === 'insert' && (!startCheck?.trim() || !endCheck?.trim() || startCheck === endCheck))) {
    throw new Error('Uso: reconstruct-trip.ts preview|verify FUENTE_JSON PLACA INICIO_MS; insert FUENTE_JSON PLACA INICIO_MS CHECK_INICIO CHECK_FIN');
  }
  const parts: unknown = JSON.parse(source);
  if (!Array.isArray(parts) || parts.length !== 3 || !['operative-public', 'local-authenticated'].includes(parts[0]) ||
    typeof parts[1] !== 'string' || new URL(parts[1]).origin !== parts[1] || typeof parts[2] !== 'string' || !parts[2]) {
    throw new Error('La fuente debe ser la clave JSON [modo, origen, namespace].');
  }
  const key = `source_key = ${literal(JSON.stringify(parts))} AND bus_id = ${literal(bus)}`;
  const start = Number(timestamp);
  if (mode === 'verify') return `SELECT trip_id, source_key, bus_id, started_at, ended_at,
    ended_at - started_at AS duration_ms, start_check_id, end_check_id, origin
    FROM tracking_trips WHERE ${key} AND started_at = ${start};`;

  const evidence = `WITH observations AS (
    SELECT source_key, bus_id, revision, check_id, evaluated_at, source_status, declared_active
    FROM tracking_observations WHERE ${key}
  ), starts AS (
    SELECT * FROM observations WHERE evaluated_at = ${start} AND source_status = 'ok' AND declared_active = 1
  ), candidate AS (
    SELECT s.source_key, s.bus_id, s.evaluated_at AS started_at, e.evaluated_at AS ended_at,
      s.check_id AS start_check_id, e.check_id AS end_check_id
    FROM starts s JOIN observations e ON e.revision = (
      SELECT MIN(revision) FROM observations
      WHERE revision > s.revision AND source_status = 'ok' AND declared_active = 0
    )
    WHERE (SELECT COUNT(*) FROM starts) = 1 AND e.evaluated_at > s.evaluated_at
      AND COALESCE((SELECT declared_active FROM observations WHERE revision < s.revision
        AND source_status = 'ok' AND declared_active IS NOT NULL ORDER BY revision DESC LIMIT 1), 0) = 0
      AND (SELECT COUNT(*) FROM observations WHERE revision BETWEEN s.revision AND e.revision)
        = e.revision - s.revision + 1
      AND NOT EXISTS (SELECT 1 FROM observations WHERE revision BETWEEN s.revision AND e.revision
        AND (evaluated_at < s.evaluated_at OR evaluated_at > e.evaluated_at))
  )`;
  if (mode === 'preview') return `${evidence}
    SELECT *, ended_at - started_at AS duration_ms, 'reconstructed' AS origin FROM candidate;`;
  return `${evidence}
    INSERT INTO tracking_trips (trip_id, source_key, bus_id, started_at, ended_at, start_check_id, end_check_id, origin)
    SELECT ${literal(randomUUID())}, source_key, bus_id, started_at, ended_at, start_check_id, end_check_id, 'reconstructed'
    FROM candidate WHERE start_check_id = ${literal(startCheck)} AND end_check_id = ${literal(endCheck)}
    ON CONFLICT (source_key, bus_id, started_at) DO NOTHING
    RETURNING trip_id, started_at, ended_at, ended_at - started_at AS duration_ms, start_check_id, end_check_id, origin;`;
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    // Evita que PowerShell 5.1 elimine las comillas del JSON al pasar argumentos nativos.
    if (args[1] === '-') args[1] = process.env.PULSO_TRIP_SOURCE ?? '';
    console.log(reconstructionSql(args));
  }
  catch (error) { console.error((error as Error).message); process.exitCode = 1; }
}
