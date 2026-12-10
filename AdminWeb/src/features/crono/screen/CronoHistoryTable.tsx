import { Badge } from '../../../shared/ui/StatusBadge';
import type { CronoHistory } from '../services/crono_service';
import { closurePresentation, formatCount, formatDuration, formatLimaMoment,
  stoppedReasonLabels, validationPresentation } from '../cronoPresentation';

export function CronoHistoryTable({ history, now }: { history: CronoHistory; now: number }) {
  if (history.sessions.length === 0) {
    return <p className="crono-history-empty">Sin sesiones registradas para este modo.</p>;
  }
  return <div className="crono-table-scroll" role="region" aria-label="Historial de sesiones" tabIndex={0}>
    <table className="crono-table">
      <thead><tr>
        <th scope="col">Inicio</th>
        <th scope="col">Fin</th>
        <th scope="col">Duración</th>
        <th scope="col">Validación</th>
        <th scope="col">Telemetría</th>
        <th scope="col">Interrupciones</th>
        <th scope="col">Cierre</th>
        <th scope="col">Motivo</th>
      </tr></thead>
      <tbody>
        {history.sessions.map(session => {
          const closure = closurePresentation[session.closure];
          const validation = validationPresentation[session.validationStatus];
          return <tr key={session.sessionId}>
            <th scope="row">
              <time dateTime={new Date(session.startedAt).toISOString()}>
                {formatLimaMoment(session.startedAt, now)}
              </time>
              <span className="crono-detail-note crono-mono">{session.sessionId}</span>
            </th>
            <td>{session.endedAt === null ? 'Sin cierre'
              : <time dateTime={new Date(session.endedAt).toISOString()}>
                {formatLimaMoment(session.endedAt, now)}
              </time>}</td>
            <td>{formatDuration(session.durationMs)}</td>
            <td><Badge tone={validation.tone}>{validation.label}</Badge></td>
            <td>{formatCount(session.telemetryInserted)}</td>
            <td>
              {formatCount(session.interruptions)}
              <span className="crono-detail-note">{formatCount(session.resumed)} reanudaciones</span>
            </td>
            <td>
              <Badge tone={closure.tone}>{closure.label}</Badge>
              {session.streamCloseFailed ? <span className="crono-detail-note">Cierre de stream fallido</span> : null}
            </td>
            <td>{session.stoppedReason === null ? '—'
              : stoppedReasonLabels[session.stoppedReason] ?? session.stoppedReason}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
