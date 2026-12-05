import { useState } from 'react';
import { Button } from '../../../shared/ui/Button';
import { CardHeader } from '../../../shared/ui/Card';
import { EmptyState } from '../../../shared/ui/Feedback';
import { Field } from '../../../shared/ui/Field';
import { Badge } from '../../../shared/ui/StatusBadge';
import { formatDuration, formatMoment, tripDurationLabels, tripHistory } from '../pulsoPresentation';
import type { TripRecord } from '../services/pulso_service';
import { HistoryTable } from './HistoryTable';

export function TripHistoryPanel({ trips }: { trips?: TripRecord[] | null }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [classification, setClassification] = useState('');
  const invalidRange = !!from && !!to && from > to;
  const { records, days } = tripHistory(trips ?? [], from, to, classification);
  return <>
    <CardHeader title="Historial de recorridos" description="Hasta los últimos 200 recorridos cerrados. Horas de Lima." />
    <div className="card-body">
      {trips == null ? <p className="pulso-notice" role="status">Historial no disponible. Vuelve a intentar con Actualizar.</p> : <>
        <div className="pulso-trip-filters">
          <Field id="pulso-trip-from" label="Desde" type="date" value={from} onChange={e => setFrom(e.target.value)} />
          <Field id="pulso-trip-to" label="Hasta" type="date" value={to} onChange={e => setTo(e.target.value)} />
          <div className="field"><label className="field-label" htmlFor="pulso-trip-class">Clasificación</label>
            <select className="field-input" id="pulso-trip-class" value={classification} onChange={e => setClassification(e.target.value)}>
              <option value="">Todas</option>
              {tripDurationLabels.map(label => <option key={label}>{label}</option>)}
            </select>
          </div>
          <Button type="button" variant="secondary" disabled={!from && !to && !classification}
            onClick={() => { setFrom(''); setTo(''); setClassification(''); }}>Limpiar filtros</Button>
        </div>
        {invalidRange ? <p className="pulso-notice" role="status">La fecha Hasta no puede ser anterior a Desde.</p> :
          records.length === 0 ? <EmptyState title={trips.length ? 'Sin coincidencias' : 'Sin recorridos cerrados registrados'}
            hint={trips.length ? 'Cambia los filtros para ver otros recorridos.' : 'PULSO conserva únicamente los recorridos que alcanza a observar.'} /> : <>
            <h3>Tiempo acumulado por día</h3>
             <HistoryTable label="Tiempo acumulado por día" columns={['Fecha', 'Duración total', 'Recorridos']}>
               {days.map(day => <tr key={day.date}>
                 <th scope="row"><time dateTime={day.date}>{day.date.split('-').reverse().join('/')}</time></th>
                 <td>{formatDuration(day.durationMs)}</td><td>{day.count}</td>
               </tr>)}
             </HistoryTable>
             <h3>Recorridos cerrados</h3>
             <HistoryTable label="Recorridos cerrados"
               columns={['Bus', 'Fecha de inicio', 'Inicio observado', 'Fin observado', 'Duración', 'Clasificación', 'Incidentes asociados']}>
               {records.map(trip => <tr key={trip.id}>
                 <th scope="row">Bus {trip.busId}</th><td>{trip.date.split('-').reverse().join('/')}</td>
                 <td>{formatMoment(trip.startedAt)}</td><td>{formatMoment(trip.endedAt)}</td>
                 <td>{formatDuration(trip.durationMs)}</td><td><Badge tone="neutral">{trip.label}</Badge></td>
                 <td>{trip.incidentCount}</td>
               </tr>)}
             </HistoryTable>
          </>}
      </>}
      <p className="pulso-footnote">La duración se basa en el inicio y fin observados e incluye interrupciones. Los totales de los recorridos filtrados se atribuyen al día de inicio.</p>
    </div>
  </>;
}
