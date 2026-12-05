import { useEffect, useRef, useState } from 'react';
import { onValue, push, ref } from 'firebase/database';
import { firebaseAuth, firebaseConfig, firebaseDatabase } from '../../../shared/config/firebase';
import { T04_DATABASE_PORT, T04_HOST, T04_PROJECT } from '../../../shared/config/t04Emulators';
import { Button } from '../../../shared/ui/Button';
import { ConfirmDialog } from '../../../shared/ui/Modal';
import { matchingAck, parseStopChannel, pendingStop, sameStopTarget, submitStop } from '../services/remoteStop';
import type { AckStatus, StopChannel, StopIdentity, StopOrder, StopSubmission } from '../services/remoteStop';

const messages: Record<AckStatus, string> = {
  confirmed: 'Parada ejecutada por PILOTO · Firebase confirmado.',
  stop_failed: 'PILOTO informó un fallo de parada.',
  publication_failed: 'PILOTO informó la parada local, pero falló la publicación en Firebase.',
};
const failures = {
  unavailable: 'No hay un PILOTO disponible para este recorrido.',
  changed: 'El recorrido cambió. Revisa el destino antes de volver a confirmar.',
  pending: 'Ya existe una orden vigente para este recorrido.',
  rejected: 'Firebase rechazó la orden. Verifica el recorrido y los permisos antes de volver a intentar.',
  communication: 'No se pudo verificar el canal privado en Firebase.',
};

function endpoint() {
  if (import.meta.env.DEV && import.meta.env.MODE === 'pulso-local') {
    return { origin: 'http://127.0.0.1:19000', namespace: 'demo-pulso-api' };
  }
  if (import.meta.env.DEV && import.meta.env.MODE === 't04-local') {
    return { origin: `http://${T04_HOST}:${T04_DATABASE_PORT}`, namespace: T04_PROJECT };
  }
  return { origin: firebaseConfig.databaseURL };
}

type Attempt = { order: StopOrder; accepted: boolean; ack: AckStatus | null };

export function RemoteStopControl({ busId, active, now, retain }: {
  busId: string; active: boolean; now: number; retain: () => void;
}) {
  const uid = firebaseAuth.currentUser?.uid;
  const [channel, setChannel] = useState<StopChannel | null>(null);
  const [offset, setOffset] = useState<number | null>(null);
  const [connected, setConnected] = useState(false);
  const [readError, setReadError] = useState(false);
  const [selected, setSelected] = useState<StopIdentity | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<keyof typeof failures | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!uid) return;
    const path = ref(firebaseDatabase, `/pilotoStop/${busId}`);
    const stopChannel = onValue(path, snapshot => {
      try {
        const fresh = parseStopChannel(snapshot.val());
        setReadError(false);
        setChannel(fresh);
      } catch { setChannel(null); setReadError(true); }
    }, () => { setChannel(null); setReadError(true); });
    const stopOffset = onValue(ref(firebaseDatabase, '.info/serverTimeOffset'), snapshot => {
      const value: unknown = snapshot.val();
      setOffset(typeof value === 'number' && Number.isFinite(value) ? value : null);
    });
    const stopConnection = onValue(ref(firebaseDatabase, '.info/connected'), snapshot => setConnected(snapshot.val() === true));
    return () => {
      stopChannel(); stopOffset(); stopConnection();
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [busId, uid]);

  useEffect(() => {
    if (!channel) return;
    setAttempt(previous => {
      if (!previous) return previous;
      if (channel.target && !sameStopTarget(previous.order, channel.target)) return null;
      if (previous.ack) return previous;
      const ack = matchingAck(previous.order, channel.ack);
      const stored = channel.request?.commandId === previous.order.commandId && sameStopTarget(channel.request, previous.order);
      return ack || (!previous.accepted && stored) ? { ...previous, accepted: true, ack } : previous;
    });
  }, [channel, attempt?.order]);

  const target = channel?.target;
  const currentAttempt = attempt && (!target || sameStopTarget(attempt.order, target)) ? attempt : null;
  const serverNow = now + (offset ?? 0);
  const held = !!(channel && target && pendingStop(channel, target, serverNow));
  const localHold = !!(currentAttempt && target && currentAttempt.order.expiresAt > serverNow);
  const ready = !!(uid && active && connected && offset !== null && target?.available && !held && !localHold && !busy);

  async function confirm() {
    if (!selected || inFlight.current) return;
    setSelected(null);
    if (target && !sameStopTarget(selected, target)) { setFeedback('changed'); return; }
    if (!ready) {
      setFeedback(held || localHold ? 'pending' : !connected || readError ? 'communication' : 'unavailable');
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setFeedback(null);
    setBusy(true);
    retain();
    let result: StopSubmission;
    try {
      result = await submitStop({
        ...endpoint(), now: () => Date.now() + offset!,
        newId: () => push(ref(firebaseDatabase, `/pilotoStop/${busId}/request`)).key,
        getSession: () => {
          const user = firebaseAuth.currentUser;
          return user?.uid === uid && uid ? { uid, token: () => user.getIdToken() } : null;
        },
      }, busId, selected, controller.signal);
    } catch { result = { kind: 'communication' }; }
    if (controller.signal.aborted) return;
    inFlight.current = null;
    setBusy(false);
    if ('order' in result) setAttempt({ order: result.order, accepted: result.kind === 'sent', ack: result.ack ?? null });
    else setFeedback(result.kind);
  }

  const tracked = currentAttempt?.order ?? (target && channel?.request && sameStopTarget(channel.request, target) ? channel.request : null);
  const ack = currentAttempt?.ack ?? (tracked ? matchingAck(tracked, channel?.ack ?? null) : null);
  const status = busy ? 'Enviando orden…' : ack ? messages[ack] : tracked
    ? tracked.expiresAt <= serverNow
      ? 'Orden vencida · El plazo de ejecución terminó sin confirmación. Aún puede llegar una confirmación tardía.'
      : currentAttempt && !currentAttempt.accepted
        ? 'No se pudo confirmar el envío. Se espera la respuesta de PILOTO.'
        : 'Orden enviada · Esperando confirmación de PILOTO.'
    : null;
  const availability = readError || (channel && !connected) ? 'Canal privado de Firebase no disponible.'
    : !active ? null : !channel || offset === null || !connected ? 'Consultando disponibilidad de PILOTO…'
      : !target?.available ? 'Sin destinatario disponible para detención remota.' : null;

  if (!active && !status && !feedback) return null;
  return <div className="pulso-technical">
    {active ? <Button type="button" variant="secondary" disabled={!ready}
      onClick={() => { if (ready && target) setSelected({ runId: target.runId, pilotUid: target.pilotUid }); }}>
      Detener recorrido
    </Button> : null}
    <div role="status">
      {status ? <p className="pulso-footnote">{status}</p> : null}
      {availability ? <p className="pulso-footnote">{availability}</p> : null}
      {feedback ? <p className="pulso-footnote">{failures[feedback]}</p> : null}
    </div>
    <ConfirmDialog open={selected !== null} title={`Detener recorrido · ${busId}`}
      message={`Confirma que el bus ${busId} terminó su jornada. Se enviará a PILOTO una orden de detención válida por 90 segundos.`}
      confirmLabel="Enviar orden de detención" danger onConfirm={() => { void confirm(); }} onCancel={() => setSelected(null)} />
  </div>;
}
