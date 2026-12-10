import { Card, CardHeader } from '../../../shared/ui/Card';
import { Badge } from '../../../shared/ui/StatusBadge';
import { Icon } from '../../../shared/ui/Icon';
import type { CronoStatus } from '../services/crono_service';
import {
  closurePresentation, collectorPresentation, externalBusyPresentation, failureLabels,
  formatCount, formatLimaMoment, formatMoment, formatRetry, formatDuration, modeLabels,
  streamPresentation, validationPresentation,
} from '../cronoPresentation';

export function CronoStatusPanel({ status, receivedAt, now, stale }: {
  status: CronoStatus; receivedAt: number; now: number; stale: boolean;
}) {
  const collector = collectorPresentation[status.state];
  const stream = streamPresentation[status.streamState];
  const external = externalBusyPresentation(status.external_busy);
  const run = status.run;
  const closure = run === null ? null : closurePresentation[run.closure];
  const validation = run?.validationStatus === null || run?.validationStatus === undefined
    ? null : validationPresentation[run.validationStatus];

  return <Card className={`crono-panel crono-panel--${collector.tone}`}>
    <CardHeader title="Estado del colector" action={<Badge tone={collector.tone}>{collector.label}</Badge>} />
    <div className="card-body">
      {stale ? <p className="crono-notice" role="status">Los datos corresponden a la última consulta guardada;
        no confirman el estado actual del colector.</p> : null}
      <div className="crono-status">
        <span className={`crono-status-icon crono-status-icon--${collector.tone}`}>
          <Icon name={collector.tone === 'success' ? 'checkCircle'
            : collector.tone === 'warning' ? 'alert' : 'activity'} size={24} />
        </span>
        <div>
          <h3>{collector.label}</h3>
          <p>{collector.description}</p>
        </div>
      </div>
      <dl className="crono-details">
        <div><dt>Conexión</dt><dd><Badge tone={stream.tone}>{stream.label}</Badge></dd></div>
        <div><dt>Otro proceso</dt><dd><Badge tone={external.tone}>{external.label}</Badge></dd></div>
        <div><dt>Última consulta</dt><dd title={formatMoment(receivedAt)}>{formatLimaMoment(receivedAt, now)}</dd></div>
        <div><dt>Muestreo del servicio</dt><dd title={formatMoment(status.sampledAt)}>{formatLimaMoment(status.sampledAt, now)}</dd></div>
      </dl>
      {run === null ? <p className="crono-footnote">Sin ejecución registrada en este supervisor.</p> : <>
        <div className="crono-run-heading">
          <div>
            <span className="crono-kicker">Ejecución actual</span>
            <h3>{modeLabels[run.mode]}</h3>
          </div>
          {closure ? <Badge tone={closure.tone}>{closure.label}</Badge> : null}
        </div>
        <dl className="crono-details">
          <div><dt>Sesión</dt><dd className="crono-mono">{run.sessionId ?? 'Sin sesión creada'}</dd></div>
          <div><dt>Inicio</dt><dd title={formatMoment(run.startedAt)}>{formatLimaMoment(run.startedAt, now)}</dd></div>
          <div><dt>Fin</dt><dd title={formatMoment(run.endedAt)}>{formatLimaMoment(run.endedAt, now)}</dd></div>
          <div><dt>Duración</dt><dd>{formatDuration(run.durationMs)}</dd></div>
          <div><dt>Telemetría insertada</dt><dd>{formatCount(run.telemetryInserted)}</dd></div>
          <div><dt>Interrupciones / reanudaciones</dt>
            <dd>{formatCount(run.interruptions)} / {formatCount(run.resumed)}</dd></div>
          <div><dt>Validación</dt><dd>{validation ? <Badge tone={validation.tone}>{validation.label}</Badge> : '—'}</dd></div>
          <div><dt>Reintento de conexión</dt><dd>{formatRetry(run.retryInMs)}</dd></div>
        </dl>
        {run.failure ? <p className="crono-notice crono-notice--danger" role="status">
          Fallo registrado: {failureLabels[run.failure]}.
        </p> : null}
        {run.streamCloseFailed ? <p className="crono-notice crono-notice--warning" role="status">
          El cierre del stream no se pudo confirmar.
        </p> : null}
      </>}
      <details className="crono-technical">
        <summary>Detalles técnicos</summary>
        <dl className="crono-details">
          <div><dt>Versión de control</dt><dd className="crono-mono">{status.controlVersion}</dd></div>
          <div><dt>Run ID</dt><dd className="crono-mono">{run?.runId ?? '—'}</dd></div>
          <div><dt>Cierre del run</dt><dd>{closure ? `${closure.label} — ${closure.note}` : '—'}</dd></div>
          <div><dt>Estado del stream</dt><dd>{stream.label}</dd></div>
        </dl>
      </details>
    </div>
  </Card>;
}
