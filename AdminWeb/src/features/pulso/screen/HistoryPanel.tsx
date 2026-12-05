import { useState } from 'react';
import { Card } from '../../../shared/ui/Card';
import { Badge } from '../../../shared/ui/StatusBadge';
import { formatDuration, formatMoment, incidentLabels, closeLabels } from '../pulsoPresentation';
import type { Incident, TripRecord } from '../services/pulso_service';
import { TripHistoryPanel } from './TripHistoryPanel';
import { HistoryTable } from './HistoryTable';

export function HistoryPanel({ trips, incidents }: {
  trips?: TripRecord[] | null; incidents?: (Incident & { busId: string })[];
}) {
  const [view, setView] = useState<'trips' | 'incidents'>('trips');
  return <Card className="pulso-archive">
    <div className="pulso-history-tabs" role="group" aria-label="Vista del historial">
      <button type="button" aria-pressed={view === 'trips'} aria-controls="pulso-trips"
        onClick={() => setView('trips')}>Recorridos</button>
      <button type="button" aria-pressed={view === 'incidents'} aria-controls="pulso-incident-history"
        onClick={() => setView('incidents')}>Incidentes históricos</button>
    </div>
    <section id="pulso-trips" hidden={view !== 'trips'}><TripHistoryPanel trips={trips} /></section>
    <section id="pulso-incident-history" hidden={view !== 'incidents'}>
      <div className="card-header"><div><h2>Historial de incidentes</h2>
        <p className="card-desc">Últimos 20 incidentes, abiertos y cerrados, del más reciente al más antiguo. Horas de Lima.</p></div></div>
      <div className="card-body">
        {incidents?.length ? <HistoryTable label="Incidentes históricos"
          columns={['Incidente', 'Estado', 'Inicio', 'Última observación', 'Cierre', 'Duración registrada', 'Resultado']}>
          {incidents.map(item => <tr key={item.id}>
            <th scope="row">{incidentLabels[item.kind]}<span className="pulso-detail-note">Bus {item.busId}</span></th>
            <td><Badge tone={item.closedAt === null ? 'warning' : 'neutral'}>{item.closedAt === null ? 'Abierto' : 'Cerrado'}</Badge></td>
            <td>{formatMoment(item.openedAt)}</td><td>{formatMoment(item.updatedAt)}</td>
            <td>{item.closedAt === null ? 'Sin cierre registrado' : formatMoment(item.closedAt)}</td>
            <td>{item.closedAt === null ? '—' : formatDuration(item.durationMs!)}</td>
            <td>{item.closedAt === null ? '—' : closeLabels[item.closeReason!]}</td>
          </tr>)}
        </HistoryTable> : <p className="pulso-history-empty">Sin incidentes registrados.
          {incidents ? ' Las revisiones del servicio sí están guardadas.' : ''}</p>}
      </div>
    </section>
  </Card>;
}
