import type { TrackingSnapshot } from './trackingStore.ts';

export function tripStatements(
  db: D1Database, sourceKey: string, busId: string, checkId: string, evaluatedAt: number,
  previous: TrackingSnapshot | null, observedStart: number | null, inactiveObserved: boolean,
): D1PreparedStatement[] {
  const priorStart = previous?.observedTripStartedAt ?? null;
  const closing = inactiveObserved && priorStart !== null;
  const start = closing ? priorStart : observedStart;
  if (start === null) return [];
  const accepted = `EXISTS (SELECT 1 FROM tracking_state
    WHERE source_key = ? AND bus_id = ? AND last_check_id = ?)`;
  const token = [sourceKey, busId, checkId];
  // Si un Worker anterior cambió el período, conservar la fila sin atribuirle un cierre.
  const retire = db.prepare(`UPDATE tracking_trips SET superseded = 1
    WHERE source_key = ? AND bus_id = ? AND ended_at IS NULL AND superseded = 0
      AND started_at <> ? AND ${accepted}`).bind(sourceKey, busId, start, ...token);
  // El primer chequeo del Worker nuevo también puede ser el que observa false.
  const write = db.prepare(`INSERT INTO tracking_trips
      (trip_id, source_key, bus_id, started_at, ended_at, start_check_id, end_check_id, origin)
    SELECT ?, ?, ?, ?, ?, ?, ?, 'observed' WHERE ${accepted}
    ON CONFLICT (source_key, bus_id, started_at) DO UPDATE SET
      ended_at = excluded.ended_at, end_check_id = excluded.end_check_id
    WHERE excluded.ended_at IS NOT NULL AND tracking_trips.ended_at IS NULL AND tracking_trips.superseded = 0`)
    .bind(crypto.randomUUID(), sourceKey, busId, start, closing ? evaluatedAt : null,
      previous?.monitoringActive ? null : checkId, closing ? checkId : null, ...token);
  return [retire, write];
}
