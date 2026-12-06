import { Fragment, useState } from 'react';
import { Button } from '../../../shared/ui/Button';
import { EmptyState } from '../../../shared/ui/Feedback';
import { Field } from '../../../shared/ui/Field';
import { Badge } from '../../../shared/ui/StatusBadge';
import { barRatio, dayParts, formatClock, formatDayLabel, formatDuration, formatLimaMoment, formatMoment,
  groupTripsByDate, historyPeriodLabels, historyPeriods, limaDayKey, periodRange, tripHistory } from '../pulsoPresentation';
import type { HistoryPeriod } from '../pulsoPresentation';
import type { TripRecord } from '../services/pulso_service';
import { HistoryTable } from './HistoryTable';

export function TripHistoryPanel({ trips, now }: { trips?: TripRecord[] | null; now: number }) {
  const [period, setPeriod] = useState<HistoryPeriod>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const range = periodRange(period, now, customFrom, customTo);
  const { records, days } = tripHistory(trips ?? [], range.from, range.to, '');
  const groups = groupTripsByDate(records);
  const maxDay = days.reduce((max, day) => Math.max(max, day.durationMs), 0);
  const showBus = new Set(records.map(trip => trip.busId)).size > 1;
  const filtered = period !== 'all' || !!customFrom || !!customTo;
  const today = limaDayKey(now);
  const columns = [...(showBus ? ['Bus'] : []), 'Inicio', 'Fin', 'Duración', 'Incidentes', 'Detalle'];
  function reset() {
    setPeriod('all');
    setCustomFrom('');
    setCustomTo('');
  }
  return <>
    <div className="card-body">
      {trips == null ? <p className="pulso-notice" role="status">Historial no disponible. Vuelve a intentar con Actualizar.</p> : <>
        <div className="pulso-trip-filters">
          <div className="field">
            <label className="field-label" htmlFor="pulso-trip-period">Periodo</label>
            <select className="field-input" id="pulso-trip-period" value={period}
              onChange={event => setPeriod(event.target.value as HistoryPeriod)}>
              {historyPeriods.map(value => <option key={value} value={value}>{historyPeriodLabels[value]}</option>)}
            </select>
          </div>
          {period === 'custom' ? <>
            <Field id="pulso-trip-from" label="Desde" type="date" value={customFrom}
              onChange={event => setCustomFrom(event.target.value)} />
            <Field id="pulso-trip-to" label="Hasta" type="date" value={customTo}
              onChange={event => setCustomTo(event.target.value)} />
          </> : null}
          <Button type="button" variant="secondary" disabled={!filtered} onClick={reset}>Limpiar filtros</Button>
        </div>
        {range.invalid ? <p className="pulso-notice" role="status">La fecha Hasta no puede ser anterior a Desde.</p> :
          records.length === 0 ? <EmptyState title={trips.length ? 'Sin coincidencias' : 'Sin recorridos cerrados registrados'}
            hint={trips.length ? 'Cambia el periodo para ver otros recorridos.' : 'PULSO conserva únicamente los recorridos que alcanza a observar.'} /> : <>
            <section className="pulso-daily" aria-labelledby="pulso-daily-title">
              <div className="pulso-section-heading">
                <h3 id="pulso-daily-title">Resumen diario</h3>
                <p>Duración observada de los recorridos filtrados, atribuida al día de inicio.</p>
              </div>
              <ul className="pulso-day-list">
                {days.map(day => {
                  const parts = dayParts(day.date);
                  const current = day.date === today;
                  return <li key={day.date} className={`pulso-day${current ? ' pulso-day--today' : ''}`}>
                    <div className="pulso-day-label"><time dateTime={day.date}>{parts.short}</time><span>{parts.weekday}</span></div>
                    <div className="pulso-day-bar" aria-hidden="true">
                      <span style={{ width: `${barRatio(day.durationMs, maxDay) * 100}%` }} />
                    </div>
                    <div className="pulso-day-meta"><strong>{formatDuration(day.durationMs)}</strong>
                      <span>{day.count} {day.count === 1 ? 'recorrido' : 'recorridos'}</span></div>
                  </li>;
                })}
              </ul>
              <p className="pulso-footnote">Las barras comparan la duración total de cada día con el máximo del periodo filtrado.</p>
            </section>
            <section className="pulso-trip-list" aria-labelledby="pulso-trip-list-title">
              <div className="pulso-section-heading"><h3 id="pulso-trip-list-title">Recorridos cerrados</h3></div>
              <HistoryTable label="Recorridos cerrados" columns={columns}>
                {groups.map(group => <Fragment key={group.date}>
                  <tr className={`pulso-trip-group${group.date === today ? ' pulso-trip-group--today' : ''}`}>
                    <th colSpan={columns.length} scope="colgroup">{formatDayLabel(group.date)}
                      {group.date === today ? <span className="pulso-today-tag">Hoy</span> : null}</th>
                  </tr>
                  {group.trips.map((trip, index) => {
                    const detailId = `pulso-trip-detail-${group.date}-${index}`;
                    const open = expanded === trip.id;
                    return <Fragment key={trip.id}>
                      <tr className="pulso-trip-row">
                        {showBus ? <th scope="row">Bus {trip.busId}</th> : null}
                        <td><time className="pulso-trip-start" dateTime={new Date(trip.startedAt).toISOString()}>
                          {formatClock(trip.startedAt, false)}</time></td>
                        <td className="pulso-trip-end">{formatLimaMoment(trip.endedAt, trip.startedAt, false)}</td>
                        <td className="pulso-trip-duration">{formatDuration(trip.durationMs)}</td>
                        <td>{trip.incidentCount ? <span className="pulso-incident-count">{trip.incidentCount}</span>
                          : <span className="pulso-zero">0</span>}</td>
                        <td><button type="button" className="pulso-detail-toggle" aria-expanded={open}
                          aria-controls={detailId} onClick={() => setExpanded(open ? null : trip.id)}>
                          {open ? 'Ocultar' : 'Detalle'}</button></td>
                      </tr>
                      {open ? <tr className="pulso-trip-detail-row" id={detailId}>
                        <td colSpan={columns.length}>
                          <dl className="pulso-trip-detail-grid">
                            <div><dt>Placa</dt><dd>Bus {trip.busId}</dd></div>
                            <div><dt>Inicio</dt><dd>{formatMoment(trip.startedAt)}</dd></div>
                            <div><dt>Fin</dt><dd>{formatMoment(trip.endedAt)}</dd></div>
                            <div><dt>Duración</dt><dd>{formatDuration(trip.durationMs)}</dd></div>
                            <div><dt>Clasificación</dt><dd><Badge tone="neutral">{trip.label}</Badge></dd></div>
                            <div><dt>Incidentes asociados</dt><dd>{trip.incidentCount}</dd></div>
                          </dl>
                        </td>
                      </tr> : null}
                    </Fragment>;
                  })}
                </Fragment>)}
              </HistoryTable>
            </section>
          </>}
      </>}
      <p className="pulso-footnote">La duración se basa en el inicio y fin observados e incluye interrupciones.
        {' '}Los totales de los recorridos filtrados se atribuyen al día de inicio.</p>
    </div>
  </>;
}
