import { useState } from 'react';
import { Button } from '../../../shared/ui/Button';
import { Card, CardHeader } from '../../../shared/ui/Card';
import { EmptyState } from '../../../shared/ui/Feedback';
import { Field } from '../../../shared/ui/Field';
import { Badge } from '../../../shared/ui/StatusBadge';
import { formatDuration, formatMoment, tripDurationLabels, tripHistory } from '../pulsoPresentation';
import type { TripRecord } from '../services/pulso_service';

export function TripHistoryPanel({ trips }: { trips?: TripRecord[] | null }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [classification, setClassification] = useState('');
  const invalidRange = !!from && !!to && from > to;
  const { records, days } = tripHistory(trips ?? [], from, to, classification);
  return <Card>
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
            <ul className="pulso-incidents">{days.map(day => <li key={day.date}>
              <time dateTime={day.date}>{day.date.split('-').reverse().join('/')}</time> · {formatDuration(day.durationMs)} · {day.count} {day.count === 1 ? 'recorrido' : 'recorridos'}
            </li>)}</ul>
            <ul className="pulso-incidents" aria-label="Recorridos cerrados">{records.map(trip => <li key={trip.id} className="pulso-incident">
              <div className="pulso-incident-heading"><h4>Bus {trip.busId}</h4><Badge tone="neutral">{trip.label}</Badge></div>
              <dl className="pulso-details pulso-incident-details">
                <div><dt>Fecha de inicio</dt><dd>{trip.date.split('-').reverse().join('/')}</dd></div>
                <div><dt>Inicio observado</dt><dd>{formatMoment(trip.startedAt)}</dd></div>
                <div><dt>Fin observado</dt><dd>{formatMoment(trip.endedAt)}</dd></div>
                <div><dt>Duración</dt><dd>{formatDuration(trip.durationMs)}</dd></div>
                <div><dt>Incidentes asociados</dt><dd>{trip.incidentCount}</dd></div>
              </dl>
            </li>)}</ul>
          </>}
      </>}
      <p className="pulso-footnote">La duración se basa en el inicio y fin observados e incluye interrupciones. Los totales de los recorridos filtrados se atribuyen al día de inicio.</p>
    </div>
  </Card>;
}
