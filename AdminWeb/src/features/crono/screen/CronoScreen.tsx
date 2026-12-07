import { useEffect, useRef, useState } from 'react';
import { firebaseAuth } from '../../../shared/config/firebase';
import { readCronoApiUrl } from '../../../shared/config/env';
import { Card, CardHeader } from '../../../shared/ui/Card';
import { Button } from '../../../shared/ui/Button';
import { Badge } from '../../../shared/ui/StatusBadge';
import { EmptyState, Spinner } from '../../../shared/ui/Feedback';
import { Icon } from '../../../shared/ui/Icon';
import { ConfirmDialog } from '../../../shared/ui/Modal';
import {
  CronoApiError, executionModes, getCronoHistory, getCronoStatus, startCronoRun, stopCronoRun,
  toCronoApiError, type CronoHistory, type CronoStatus, type ExecutionMode,
} from '../services/crono_service';
import {
  canStart, canStop, closurePresentation, collectorPresentation, cronoErrorMessage,
  isActiveCollector, modeLabels, statusSignature, stopResultLabels,
} from '../cronoPresentation';
import { CronoStatusPanel } from './CronoStatusPanel';
import { CronoHistoryTable } from './CronoHistoryTable';
import '../crono.css';

type StatusView =
  | { kind: 'loading' }
  | { kind: 'ready'; data: CronoStatus; receivedAt: number; error: CronoApiError | null }
  | { kind: 'error'; error: CronoApiError };

type HistoryView =
  | { kind: 'loading' }
  | { kind: 'ready'; data: CronoHistory; error: CronoApiError | null }
  | { kind: 'error'; error: CronoApiError };

type Action = 'start' | 'stop';

export function CronoScreen() {
  const available = readCronoApiUrl() !== null;
  const [mode, setMode] = useState<ExecutionMode>('operativo');
  const [statusView, setStatusView] = useState<StatusView>({ kind: 'loading' });
  const [historyView, setHistoryView] = useState<HistoryView>({ kind: 'loading' });
  const [statusRefreshing, setStatusRefreshing] = useState(false);
  const [historyRefreshing, setHistoryRefreshing] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [actionError, setActionError] = useState<CronoApiError | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const refreshRef = useRef<{ status: (manual?: boolean) => void; history: (manual?: boolean) => void }>({
    status: () => {}, history: () => {},
  });
  const actionAbort = useRef<AbortController | null>(null);
  const actionLock = useRef(false);
  const pollEpoch = useRef(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    let alive = true;
    let timer: number | undefined;
    let statusBusy = false;
    let historyBusy = false;
    let statusQueued = false;
    let historyQueued = false;
    let lastActive = false;
    let lastSignature = '';
    const getToken = () => firebaseAuth.currentUser?.getIdToken() ?? Promise.resolve(null);

    function clearTimer() {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    }

    function schedule(delay: number) {
      clearTimer();
      if (!alive || document.hidden) return;
      timer = window.setTimeout(() => { void loadStatus(false); }, delay);
    }

    async function loadHistory(manual = false) {
      if (!alive) return;
      if (historyBusy) {
        if (manual) historyQueued = true;
        return;
      }
      const epoch = pollEpoch.current;
      historyBusy = true;
      if (manual) setHistoryRefreshing(true);
      try {
        const data = await getCronoHistory(mode, getToken, controller.signal);
        if (!alive || epoch !== pollEpoch.current) return;
        setHistoryView({ kind: 'ready', data, error: null });
      } catch (error) {
        if (!alive || epoch !== pollEpoch.current || controller.signal.aborted) return;
        const apiError = toCronoApiError(error);
        setHistoryView(previous => previous.kind === 'ready' && !apiError.denied
          ? { ...previous, error: apiError } : { kind: 'error', error: apiError });
      } finally {
        historyBusy = false;
        if (alive) setHistoryRefreshing(false);
        if (alive && historyQueued) {
          historyQueued = false;
          void loadHistory(false);
        }
      }
    }

    async function loadStatus(manual = false) {
      if (!alive) return;
      if (statusBusy) {
        if (manual) statusQueued = true;
        return;
      }
      const epoch = pollEpoch.current;
      statusBusy = true;
      if (manual) setStatusRefreshing(true);
      try {
        const data = await getCronoStatus(getToken, controller.signal);
        if (!alive || epoch !== pollEpoch.current) return;
        const receivedAt = Date.now();
        const signature = statusSignature(data);
        const changed = signature !== lastSignature;
        lastSignature = signature;
        lastActive = isActiveCollector(data.state);
        setNow(receivedAt);
        setStatusView({ kind: 'ready', data, receivedAt, error: null });
        if (changed) void loadHistory();
        schedule(lastActive ? 5_000 : 15_000);
      } catch (error) {
        if (!alive || epoch !== pollEpoch.current || controller.signal.aborted) return;
        const apiError = toCronoApiError(error);
        setStatusView(previous => previous.kind === 'ready' && !apiError.denied
          ? { ...previous, error: apiError } : { kind: 'error', error: apiError });
        schedule(lastActive ? 5_000 : 15_000);
      } finally {
        statusBusy = false;
        if (alive) setStatusRefreshing(false);
        if (alive && statusQueued) {
          statusQueued = false;
          void loadStatus(false);
        }
      }
    }

    refreshRef.current = { status: loadStatus, history: loadHistory };
    setStatusView({ kind: 'loading' });
    setHistoryView({ kind: 'loading' });
    void loadStatus();
    void loadHistory();
    const onVisibility = () => {
      if (document.hidden) {
        clearTimer();
      } else if (!statusBusy) {
        void loadStatus();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      controller.abort();
      clearTimer();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [available, mode]);

  useEffect(() => () => actionAbort.current?.abort(), []);

  const status = statusView.kind === 'ready' ? statusView.data : null;
  const stale = statusView.kind === 'ready' && statusView.error !== null;
  const statusError = statusView.kind === 'error' ? statusView.error : null;
  const startDisabled = action !== null || !status || stale || !canStart(status);
  const stopDisabled = action !== null || !status || stale || !canStop(status);
  const busy = statusRefreshing || historyRefreshing;
  const collector = status === null ? null : collectorPresentation[status.state];
  const run = status?.run ?? null;
  const runClosure = run === null ? null : closurePresentation[run.closure];

  async function runAction(kind: Action) {
    if (actionLock.current || !status) return;
    const controller = new AbortController();
    actionLock.current = true;
    actionAbort.current = controller;
    pollEpoch.current += 1;
    setAction(kind);
    setActionError(null);
    setActionMessage(null);
    try {
      const getToken = () => firebaseAuth.currentUser?.getIdToken() ?? Promise.resolve(null);
      if (kind === 'start') {
        if (!canStart(status)) throw new CronoApiError('busy');
        const data = await startCronoRun(mode, status.controlVersion, getToken, controller.signal);
        if (controller.signal.aborted) return;
        pollEpoch.current += 1;
        setStatusView({ kind: 'ready', data, receivedAt: Date.now(), error: null });
        setActionMessage(`Ejecución iniciada en modo ${(data.run?.mode ?? mode).toLowerCase()}.`);
      } else {
        const runId = status.run?.runId;
        if (!runId) throw new CronoApiError('stale_run');
        const result = await stopCronoRun(runId, getToken, controller.signal);
        if (controller.signal.aborted) return;
        pollEpoch.current += 1;
        setActionMessage(`${stopResultLabels[result.result]}.`);
      }
      setNow(Date.now());
      refreshRef.current.status(true);
      refreshRef.current.history(true);
    } catch (error) {
      if (controller.signal.aborted) return;
      const apiError = toCronoApiError(error);
      setActionError(apiError);
      if (['stale_version', 'stale_run', 'close_unconfirmed', 'busy',
        'external_busy', 'already_closed'].includes(apiError.code)) {
        pollEpoch.current += 1;
        refreshRef.current.status(true);
        refreshRef.current.history(true);
      }
    } finally {
      if (actionAbort.current === controller) actionAbort.current = null;
      actionLock.current = false;
      setAction(null);
    }
  }

  if (!available) {
    return <Card className="crono-unavailable">
      <EmptyState icon={<Icon name="info" />} title="CRONO no está disponible"
        hint="La integración con el colector local solo se habilita desde el perfil crono-local de CENTRAL. En este entorno no se realiza ninguna solicitud de loopback." />
    </Card>;
  }

  return <div className="crono-screen">
    <div className="crono-toolbar">
      <p className="crono-toolbar-note">Control local del colector. Actualización automática cada 5 s con una ejecución activa
        y cada 15 s en espera.</p>
      <div className="crono-toolbar-actions">
        <div className="crono-tabs" role="group" aria-label="Modo de CRONO">
          {executionModes.map(value => <button key={value} type="button" disabled={action !== null}
            aria-pressed={mode === value} onClick={() => {
              setMode(value);
              setActionError(null);
              setActionMessage(null);
            }}>
            {modeLabels[value]}
          </button>)}
        </div>
        <Button type="button" variant="secondary" size="sm" disabled={busy || action !== null}
          onClick={() => {
            setActionError(null);
            setActionMessage(null);
            refreshRef.current.status(true);
            refreshRef.current.history(true);
          }} icon={<Icon name="clock" size={16} />}>
          {busy ? 'Consultando…' : 'Actualizar'}
        </Button>
      </div>
    </div>

    <div className="crono-alerts" aria-live="polite">
      {statusView.kind === 'loading' ? <div className="crono-loading"><Spinner /><p>Consultando estado…</p></div> : null}
      {statusError ? <div role="alert"><EmptyState
        icon={<Icon name={statusError.denied ? 'shieldOff' : 'alert'} />}
        title={statusError.denied ? 'Acceso denegado' : 'Sin conexión con CRONO'}
        hint={cronoErrorMessage(statusError.code)} /></div> : null}
      {stale ? <p className="crono-notice" role="status">Se muestra el último estado consultado.
        {' '}No se pudo confirmar el estado actual y los controles están deshabilitados.</p> : null}
      {actionError ? <p className="crono-notice crono-notice--danger" role="alert">
        {cronoErrorMessage(actionError.code)}</p> : null}
      {actionMessage ? <p className="crono-notice crono-notice--success" role="status">{actionMessage}</p> : null}
    </div>

    <div className="crono-layout">
      <div className="crono-layout-main">
        {statusView.kind === 'ready' ? <CronoStatusPanel status={statusView.data}
          receivedAt={statusView.receivedAt} now={now} stale={statusView.error !== null} />
          : statusView.kind === 'loading' ? <Card><div className="card-body">
            <div className="crono-loading"><Spinner /><p>Leyendo el estado del colector…</p></div>
          </div></Card> : null}
      </div>
      <Card className="crono-control">
        <CardHeader title="Control" action={collector ? <Badge tone={collector.tone}>{collector.label}</Badge> : null} />
        <div className="card-body">
          <p className="crono-control-note">
            Iniciar abre una sesión nueva en modo <strong>{modeLabels[mode].toLowerCase()}</strong>.
            Detener solicita el cierre ordenado de la ejecución actual.
          </p>
          {status?.external_busy === true ? <p className="crono-notice crono-notice--warning" role="status">
            Otro proceso está usando el colector. No se puede iniciar hasta que se libere.</p> : null}
          {status?.external_busy === null && canStart(status) ? <p className="crono-notice" role="status">
            No se pudo verificar si otro proceso usa el colector. Iniciar intentará reservarlo.</p> : null}
          {runClosure && run !== null && run.closure !== 'not_created' && run.closure !== 'open'
            ? <p className="crono-notice" role="status">La última ejecución quedó en estado «{runClosure.label.toLowerCase()}».</p>
            : null}
          <div className="crono-actions">
            <Button type="button" onClick={() => setConfirm('start')} disabled={startDisabled}>
              {action === 'start' ? 'Iniciando…' : `Iniciar ${modeLabels[mode].toLowerCase()}`}
            </Button>
            <Button type="button" variant="danger" onClick={() => setConfirm('stop')} disabled={stopDisabled}>
              {action === 'stop' ? 'Deteniendo…' : 'Detener ejecución'}
            </Button>
          </div>
          {status ? <dl className="crono-details crono-control-details">
            <div><dt>Versión de control</dt><dd className="crono-mono">{status.controlVersion}</dd></div>
            <div><dt>Run actual</dt><dd className="crono-mono">{status.run?.runId ?? '—'}</dd></div>
          </dl> : null}
        </div>
      </Card>
    </div>

    <Card className="crono-history">
      <CardHeader title="Historial de sesiones"
        description={`${modeLabels[mode]} · últimas 20 sesiones`}
        action={<Button type="button" variant="secondary" size="sm" disabled={historyRefreshing || action !== null}
          onClick={() => refreshRef.current.history(true)}>Actualizar historial</Button>} />
      <div className="card-body">
        {historyView.kind === 'loading' ? <div className="crono-loading">
          <Spinner /><p>Cargando historial…</p></div> : null}
        {historyView.kind === 'error' ? <div role="alert"><EmptyState
          icon={<Icon name={historyView.error.denied ? 'shieldOff' : 'alert'} />}
          title={historyView.error.denied ? 'Acceso denegado' : 'Historial no disponible'}
          hint={cronoErrorMessage(historyView.error.code)} /></div> : null}
        {historyView.kind === 'ready' ? <>
          {historyView.error ? <p className="crono-notice" role="status">Se muestra el último historial consultado;
            no se pudo confirmar si hay sesiones nuevas.</p> : null}
          {historyView.data.database === 'missing' ? <p className="crono-notice" role="status">
            La base de este modo todavía no existe. Iniciá una ejecución para crearla.</p> : null}
          <CronoHistoryTable history={historyView.data} now={now} />
        </> : null}
      </div>
    </Card>

    <ConfirmDialog open={confirm === 'start'} title="Iniciar CRONO"
      message={`¿Iniciar una ejecución de CRONO en modo ${modeLabels[mode].toLowerCase()}? La recolección comenzará de inmediato.`}
      confirmLabel="Iniciar" busy={action === 'start'}
      onConfirm={() => { setConfirm(null); void runAction('start'); }}
      onCancel={() => setConfirm(null)} />
    <ConfirmDialog open={confirm === 'stop'} title="Detener CRONO" danger
      message="¿Solicitar la detención de la ejecución actual? El cierre puede tardar unos segundos."
      confirmLabel="Detener" busy={action === 'stop'}
      onConfirm={() => { setConfirm(null); void runAction('stop'); }}
      onCancel={() => setConfirm(null)} />
  </div>;
}
