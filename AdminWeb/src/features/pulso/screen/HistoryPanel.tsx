import { Fragment, useState } from 'react';
import { Card } from '../../../shared/ui/Card';
import { Badge } from '../../../shared/ui/StatusBadge';
import { formatDuration, formatLimaMoment, formatMoment, incidentLabels, closeLabels } from '../pulsoPresentation';
import type { Incident, TripRecord } from '../services/pulso_service';
import { TripHistoryPanel } from './TripHistoryPanel';
import { HistoryTable } from './HistoryTable';

export function HistoryPanel({ trips, incidents, now }: {
  trips?: TripRecord[] | null; incidents?: (Incident & { busId: string })[]; now: number;
}) {
  const [view, setView] = useState<'trips' | 'incidents'>('trips');
  const [expanded, setExpanded] = useState<string | null>(null);
  return <Card className="pulso-archive">
    <div className="pulso-history-tabs" role="group" aria-label="Vista del historial">
      <button type="button" aria-pressed={view === 'trips'} aria-controls="pulso-trips"
        onClick={() => setView('trips')}>Recorridos</button>
      <button type="button" aria-pressed={view === 'incidents'} aria-controls="pulso-incident-history"
        onClick={() => setView('incidents')}>Incidentes</button>
    </div>
    <section id="pulso-trips" aria-label="Recorridos cerrados" hidden={view !== 'trips'}>
      <TripHistoryPanel trips={trips} now={now} />
    </section>
    <section id="pulso-incident-history" aria-label="Incidentes" hidden={view !== 'incidents'}>
      <div className="card-body">
        {incidents?.length ? <HistoryTable label="Incidentes"
          columns={['Incidente', 'Estado', 'Inicio', 'Cierre', 'Duración', 'Resultado', 'Detalle']}>
          {incidents.map((item, index) => {
            const detailId = `pulso-incident-detail-${index}`;
            const open = expanded === item.id;
            return <Fragment key={item.id}>
              <tr className="pulso-incident-row">
                <th scope="row">{incidentLabels[item.kind]}<span className="pulso-detail-note">Bus {item.busId}</span></th>
                <td><Badge tone={item.closedAt === null ? 'warning' : 'neutral'}>{item.closedAt === null ? 'Abierto' : 'Cerrado'}</Badge></td>
                <td><time dateTime={new Date(item.openedAt).toISOString()}>{formatLimaMoment(item.openedAt, now, false)}</time></td>
                <td>{item.closedAt === null ? 'Sin cierre' : formatLimaMoment(item.closedAt, now, false)}</td>
                <td className="pulso-trip-duration">{item.closedAt === null ? '—' : formatDuration(item.durationMs!)}</td>
                <td>{item.closedAt === null ? '—' : closeLabels[item.closeReason!]}</td>
                <td><button type="button" className="pulso-detail-toggle" aria-expanded={open}
                  aria-controls={detailId} onClick={() => setExpanded(open ? null : item.id)}>
                  {open ? 'Ocultar' : 'Detalle'}</button></td>
              </tr>
              {open ? <tr className="pulso-incident-detail-row" id={detailId}>
                <td colSpan={7}>
                  <dl className="pulso-trip-detail-grid">
                    <div><dt>Inicio</dt><dd>{formatMoment(item.openedAt)}</dd></div>
                    <div><dt>Última observación</dt><dd>{formatMoment(item.updatedAt)}</dd></div>
                    <div><dt>Cierre</dt><dd>{item.closedAt === null ? 'Sin cierre registrado' : formatMoment(item.closedAt)}</dd></div>
                    <div><dt>Duración registrada</dt><dd>{item.closedAt === null ? '—' : formatDuration(item.durationMs!)}</dd></div>
                    <div><dt>Resultado</dt><dd>{item.closedAt === null ? '—' : closeLabels[item.closeReason!]}</dd></div>
                  </dl>
                </td>
              </tr> : null}
            </Fragment>;
          })}
        </HistoryTable> : <p className="pulso-history-empty">Sin incidentes registrados.
          {incidents ? ' Las revisiones del servicio sí están guardadas.' : ''}</p>}
      </div>
    </section>
  </Card>;
}
