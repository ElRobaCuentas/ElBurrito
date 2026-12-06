import { useEffect, useRef, useState } from 'react';
import { firebaseAuth } from '../../../shared/config/firebase';
import { Card, CardHeader } from '../../../shared/ui/Card';
import { Button } from '../../../shared/ui/Button';
import { Badge } from '../../../shared/ui/StatusBadge';
import { EmptyState, Spinner } from '../../../shared/ui/Feedback';
import { Icon } from '../../../shared/ui/Icon';
import { getPulso, PulsoQueryError } from '../services/pulso_service';
import type { BusData, Incident, PulsoData, ServiceState } from '../services/pulso_service';
import { checkAge, closeLabels, formatDuration, formatLimaMoment, formatMoment, incidentLabels,
  observedTripDetails, serviceAge, servicePresentation, stateLabels, tripLabels } from '../pulsoPresentation';
import '../pulso.css';
import { RemoteStopControl } from './RemoteStopControl';
import { HistoryPanel } from './HistoryPanel';

type View = { status: 'loading' } | { status: 'error'; error: PulsoQueryError } |
  { status: 'ready'; data: PulsoData; receivedAt: number; error?: PulsoQueryError };

function IncidentList({ incidents }: { incidents: (Incident & { busId?: string })[] }) {
  return <ul className="pulso-incidents">
    {incidents.map(item => <li key={item.id} className="pulso-incident">
      <div className="pulso-incident-heading">
        <h4>{incidentLabels[item.kind]}{item.busId ? <span className="pulso-detail-note">Bus {item.busId}</span> : null}</h4>
        <Badge tone={item.closedAt === null ? 'warning' : 'neutral'}>{item.closedAt === null ? 'Abierto' : 'Cerrado'}</Badge>
      </div>
      <dl className="pulso-details pulso-incident-details">
        <div><dt>Inicio</dt><dd>{formatMoment(item.openedAt)}</dd></div>
        <div><dt>Última observación</dt><dd>{formatMoment(item.updatedAt)}</dd></div>
        <div><dt>Cierre</dt><dd>{item.closedAt === null ? 'Sin cierre registrado' : formatMoment(item.closedAt)}</dd></div>
        {item.closedAt !== null ? <>
          <div><dt>Duración registrada</dt><dd>{formatDuration(item.durationMs!)}</dd></div>
          <div className="pulso-incident-result"><dt>Resultado</dt><dd>{closeLabels[item.closeReason!]}</dd></div>
        </> : null}
      </dl>
    </li>)}
  </ul>;
}

function ServicePanel({ service, age, monitor, queryFailed, openIncidents, now }: {
  service: ServiceState | null; age: { ageMs: number; old: boolean } | null;
  monitor: ReturnType<typeof servicePresentation>; queryFailed: boolean; openIncidents: number; now: number;
}) {
  return <Card className={`pulso-panel pulso-service pulso-panel--${monitor.tone}`}><CardHeader title="Servicio" />
    <div className="card-body">
      <dl className="pulso-service-rows">
        <div><dt>Revisión</dt><dd><Badge tone={monitor.tone}>{monitor.label}</Badge></dd></div>
        {service ? <>
          <div><dt>Firebase</dt><dd>{monitor.connection}</dd></div>
          <div><dt>Última revisión</dt><dd title={formatMoment(service.evaluatedAt)}>{formatLimaMoment(service.evaluatedAt, now)}</dd></div>
          <div><dt>Antigüedad</dt><dd>{age ? formatDuration(age.ageMs) : 'Sin información'}</dd></div>
          <div><dt>Buses activos</dt><dd>{service.status !== 'ok' ? 'Sin confirmar'
            : service.activeBuses.length ? service.activeBuses.join(', ') : 'Ninguno observado'}</dd></div>
          {service.invalidBuses.length ? <div><dt>Placas con datos inválidos</dt><dd>{service.invalidBuses.join(', ')}</dd></div> : null}
        </> : <div><dt>Última revisión</dt><dd>Sin comprobación de servicio</dd></div>}
        <div><dt>Incidentes abiertos</dt><dd><Badge tone={openIncidents ? 'warning' : age?.old || queryFailed ? 'neutral' : 'success'}>{openIncidents}</Badge></dd></div>
      </dl>
      {age?.old || queryFailed ? <p className="pulso-footnote">Conexión observada en la última revisión guardada; no confirma el acceso actual.</p> : null}
    </div>
  </Card>;
}

function BusPanel({ bus, receivedAt, now, savedOnly, visible, canStop, retain }: {
  bus: BusData; receivedAt: number; now: number; savedOnly: boolean;
  visible: boolean; canStop: boolean; retain: () => void;
}) {
  const state = bus.observedState;
  const check = bus.lastCheck;
  if (!state || !check) {
    return <Card className="pulso-panel pulso-command"><CardHeader title={`Bus ${bus.busId}`} />
      <div className="card-body"><p className="pulso-footnote">Sin comprobación guardada para este bus.</p></div>
    </Card>;
  }
  const age = checkAge(check, receivedAt, now);
  const trip = observedTripDetails(bus, receivedAt, now, savedOnly);
  const inactive = state.classification === 'inactive-unconfirmed' || state.classification === 'inactive-finalized';
  const uncertain = age.old || savedOnly;
  const label = stateLabels[state.classification];
  const [elapsed, elapsedNote] = trip?.elapsed.split(' (') ?? [];
  const start = state.observedTripStartedAt;
  const description = uncertain ? 'Según la última revisión guardada; falta confirmar la situación actual.'
    : tripLabels[state.classification].description;
  const showDescription = uncertain || inactive || label.tone !== 'success';
  return <Card className={`pulso-panel pulso-command pulso-panel--${uncertain ? 'warning' : label.tone}`}>
    <header className="card-header pulso-command-heading"><h2>
      <span className="pulso-kicker">{visible ? 'Recorrido actual' : 'Detención remota'}</span>
      {' '}<span className="pulso-plate">{bus.busId}</span>
    </h2><Icon name="bus" size={24} /></header>
    <div className="card-body">
      {visible ? <>
      {age.old ? <p className="pulso-notice" role="status">Datos antiguos: la última comprobación tiene {formatDuration(age.ageMs)}.
        {' '}El estado y los incidentes son los observados en ese momento; no confirman la situación actual del bus.</p> : null}
      <div className="pulso-status">
        <span className="pulso-status-icon"><Icon name={inactive ? 'bus' : label.tone === 'success' && !uncertain ? 'checkCircle' : 'info'} size={24} /></span>
        <div><h3>{uncertain ? 'Último estado: ' : ''}{tripLabels[state.classification].label}</h3>
          {showDescription ? <p>{description}</p> : null}</div>
      </div>
      {state.monitoringActive && !inactive ? <div className="pulso-trip-timing">
        {start != null ? <div className="pulso-trip-duration">
          <span className="pulso-trip-duration-label">Duración</span>
          <strong>{elapsed}</strong>
          {elapsedNote ? <span className="pulso-trip-duration-note"> ({elapsedNote}</span> : null}
        </div> : <p className="pulso-footnote">No hay un inicio confiable para calcular la duración.</p>}
        <dl className="pulso-trip-times">
          <div><dt>Inicio observado</dt><dd title={start == null ? undefined : formatMoment(start)}>{start == null
            ? 'Inicio no determinado' : formatLimaMoment(start, now)}</dd></div>
          <div><dt>Última publicación del bus</dt><dd title={state.publicationTimestamp == null ? undefined
            : formatMoment(state.publicationTimestamp)}>{formatLimaMoment(state.publicationTimestamp, now)}</dd></div>
        </dl>
      </div> : <dl className="pulso-trip-times pulso-trip-times--inactive">
        <div><dt>Última publicación del bus</dt><dd title={state.publicationTimestamp == null ? undefined
          : formatMoment(state.publicationTimestamp)}>{formatLimaMoment(state.publicationTimestamp, now)}</dd></div>
        {inactive ? <div><dt>Detención</dt><dd>{state.classification === 'inactive-finalized' ? 'Con evidencia registrada' : 'Declarada'}
          {state.classification === 'inactive-unconfirmed' ? <span className="pulso-detail-note">Sin verificación independiente</span> : null}</dd></div> : null}
      </dl>}
      <details className="pulso-technical"><summary>Detalles técnicos</summary>
        <dl className="pulso-details">
          <div><dt>Estado registrado</dt><dd>{label.label}</dd></div>
          <div><dt>Declaración del recorrido</dt><dd>{state.declaredActive === null ? 'Desconocida' : state.declaredActive ? 'Activo' : 'Inactivo'}</dd></div>
          <div><dt>Vigilancia registrada</dt><dd>{state.monitoringActive ? 'Activa' : 'Inactiva'}</dd></div>
          {start != null ? <div><dt>Inicio observado (completo)</dt><dd>{formatMoment(start)}</dd></div> : null}
          <div><dt>Última publicación (completa)</dt><dd>{formatMoment(state.publicationTimestamp)}</dd></div>
        </dl>
        {state.monitoringActive && !inactive ? <p className="pulso-footnote">Desde la primera observación activa de PULSO.
          {' '}Incluye interrupciones; no mide transmisión GPS continua.</p> : null}
      </details>
      </> : null}
      <RemoteStopControl busId={bus.busId} active={canStop} now={now} retain={retain} />
    </div>
  </Card>;
}

export function PulsoScreen() {
  const [view, setView] = useState<View>({ status: 'loading' });
  const refresh = useRef<() => void>(() => {});
  const [refreshing, setRefreshing] = useState(true);
  const [now, setNow] = useState(Date.now);
  const [stopBuses, setStopBuses] = useState<BusData[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    const load = () => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      setRefreshing(true);
      void getPulso(() => firebaseAuth.currentUser?.getIdToken() ?? Promise.resolve(null), controller.signal)
        .then(data => {
          if (!controller.signal.aborted) {
            const receivedAt = Date.now();
            setNow(receivedAt);
            setView({ status: 'ready', data, receivedAt });
          }
        }).catch((error: PulsoQueryError) => {
          if (!controller.signal.aborted) {
            // Conservar el último resultado y su reloj, pero no datos tras una denegación.
            setView(previous => previous.status === 'ready' && !error.denied
              ? { ...previous, error } : { status: 'error', error });
          }
        }).finally(() => {
          inFlight = false;
          if (!controller.signal.aborted) setRefreshing(false);
        });
    };
    refresh.current = load;
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const data = view.status === 'ready' ? view.data : null;
  const service = data?.service ?? null;
  const serviceAgeValue = service && view.status === 'ready' ? serviceAge(service, view.receivedAt, now) : null;
  const error = view.status === 'loading' ? null : view.error;
  const monitor = servicePresentation(service, !!serviceAgeValue?.old, !!error);
  const activeBuses = service?.activeBuses ?? [];
  const buses = data?.buses ?? [];
  const visibleBuses = buses.filter(bus => activeBuses.includes(bus.busId) ||
    bus.observedState?.monitoringActive || bus.activeIncidents.length > 0);
  const panels = [...visibleBuses, ...stopBuses.filter(bus => !visibleBuses.some(item => item.busId === bus.busId))];
  const multiple = activeBuses.length > 1;
  const idle = service?.status === 'ok' && visibleBuses.length === 0;
  const noData = data !== null && service === null && buses.length === 0;
  const incidentsConfirmed = !error && service?.status === 'ok' && !serviceAgeValue?.old;
  return <div className="pulso-screen">
    <div className="pulso-toolbar">
      <p className="pulso-toolbar-note">Actualización cada minuto</p>
      <Button type="button" variant="secondary" size="sm" disabled={refreshing}
        onClick={() => refresh.current()} icon={<Icon name="clock" size={16} />}>
        {refreshing ? 'Consultando…' : 'Actualizar'}
      </Button>
    </div>
    <div className="pulso-alerts" aria-live="polite" aria-busy={refreshing}>
      {view.status === 'loading' ? <div className="pulso-loading"><Spinner /><p>Cargando PULSO…</p></div> : null}
      {error ? <div role="alert"><EmptyState
        icon={<Icon name={error.denied ? 'shieldOff' : 'alert'} />}
        title={error.denied ? 'Acceso denegado' : 'Error de consulta'} hint={error.message} />
        {data ? <p className="pulso-notice">Se muestran los últimos registros consultados; no se pudo confirmar si hay comprobaciones nuevas.</p> : null}
      </div> : null}
      {noData ? <Card><EmptyState title="Sin registros de PULSO"
        hint="Todavía no hay comprobaciones guardadas del servicio. Actualizar no genera comprobaciones." /></Card> : null}
      {idle ? <Card><EmptyState title="Sin recorridos activos"
        hint="PULSO revisó Firebase y no encontró recorridos activos. Actualizar no genera comprobaciones." /></Card> : null}
      {service?.status === 'unavailable' ? <p className="pulso-notice" role="status">No se pudo consultar Firebase en la última revisión.
        {' '}Se muestran los últimos registros guardados; no confirman la situación actual.</p> : null}
      {service?.status === 'invalid' ? <p className="pulso-notice" role="status">La respuesta de Firebase no tiene el formato esperado.
        {' '}Se muestran los últimos registros guardados; no confirman la situación actual.</p> : null}
      {multiple ? <p className="pulso-notice" role="status">Anomalía: más de un bus marcado como activo. {activeBuses.join(', ')}.</p> : null}
    </div>
    {!error?.denied && (data && (service || buses.length) || stopBuses.length > 0) ?
      <div className={`pulso-summary${panels.length === 0 ? ' pulso-summary--single' : ''}`}>
        {panels.map(bus => <BusPanel key={bus.busId} bus={bus} receivedAt={view.status === 'ready' ? view.receivedAt : now}
          now={now} savedOnly={!!error || service?.status === 'invalid'} visible={visibleBuses.includes(bus)}
          canStop={!!data && !error && service?.status === 'ok' && activeBuses.includes(bus.busId) && bus.observedState?.declaredActive === true}
           retain={() => setStopBuses(previous => previous.some(item => item.busId === bus.busId) ? previous : [...previous, bus])} />)}
        {data ? <ServicePanel key="service" service={service} age={serviceAgeValue} monitor={monitor} queryFailed={!!error}
          openIncidents={data.activeIncidents.length} now={now} /> : null}
      </div>
      : null}
    {data && (service || buses.length) ? <section className="pulso-active-incidents" aria-labelledby="pulso-active-title">
      {data.activeIncidents.length ? <Card className="pulso-incident-panel pulso-panel--warning">
        <CardHeader title="Incidentes activos" action={<Badge tone="warning">{data.activeIncidents.length}</Badge>} />
        <div className="card-body"><h3 id="pulso-active-title" className="pulso-visually-hidden">Incidentes activos</h3>
          <IncidentList incidents={data.activeIncidents} /></div>
      </Card> : <p id="pulso-active-title" className={`pulso-clear${incidentsConfirmed ? '' : ' pulso-clear--uncertain'}`}>
        <Icon name={incidentsConfirmed ? 'checkCircle' : 'info'} size={18} />
        <span>{incidentsConfirmed ? 'Sin incidentes activos' : 'Sin incidentes activos en la última revisión guardada'}</span>
      </p>}
    </section> : null}
    {data ? <HistoryPanel trips={data.trips}
      incidents={service || buses.length ? data.recentIncidents : undefined} now={now} /> : null}
  </div>;
}
