import {NativeModules} from 'react-native';
import auth from '@react-native-firebase/auth';
import database, {type FirebaseDatabaseTypes} from '@react-native-firebase/database';
import {withTimeout} from '../shared/utils/timeout';

const VERIFY_MS = 4000; // T01 exige más de 5 s de vigencia al servir la lectura.
const IO_MS = 6000;
const ID = /^[-A-Za-z0-9_]{20}$/;
const isBusId = (value: string) => value.length > 0 && [...value].every(char =>
  !/\s/.test(char) && !'.#$[]/'.includes(char) && char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127);
const monotonicNow = () =>
  (globalThis as typeof globalThis & {performance: {now(): number}}).performance.now();

export type StopOutcome =
  | {localStopped: false}
  | {localStopped: true; publication: Promise<boolean> | null};

type Run = {uid: string; busId: string};
type RemoteStopOptions = {
  run: Run;
  isCurrent: () => boolean;
  stop: () => Promise<StopOutcome | undefined>;
};

async function request(
  uid: string,
  path: string,
  allowed: () => boolean,
  options: RequestInit = {},
  timeout = IO_MS,
) {
  const controller = new AbortController();
  try {
    return await withTimeout((async () => {
      const user = auth().currentUser;
      if (!allowed() || user?.uid !== uid || typeof user.getIdToken !== 'function') { return; }
      const config = database().app.options;
      const isPilotLab = NativeModules.PilotPin?.lab === true;
      const origin = isPilotLab
        ? 'http://10.0.2.2:9000'
        : config.databaseURL?.replace(/\/$/, '');
      if (!origin || (isPilotLab
        ? config.projectId !== 'demo-el-burrito-i03i04'
        : !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.(?:firebaseio\.com|firebasedatabase\.app)$/.test(origin))) { return; }
      const token = await user.getIdToken();
      if (!token || controller.signal.aborted || !allowed() || auth().currentUser?.uid !== uid) { return; }
      const query = `${isPilotLab ? 'ns=demo-el-burrito-i03i04&' : ''}auth=${encodeURIComponent(token)}`;
      const url = `${origin}${path}.json?${query}`;
      const init: RequestInit & {redirect: 'error'} = {
        ...options,
        signal: controller.signal,
        redirect: 'error',
        headers: {'Cache-Control': 'no-cache, no-store', ...options.headers},
      };
      const response = await fetch(url, init);
      if (response.status !== 200 || response.redirected || (response.url && response.url !== url)) { return; }
      return {value: (await response.json()) as unknown, etag: response.headers.get('etag')};
    })(), timeout);
  } catch {
    // El canal es opcional. No registrar errores de transporte que pueden incluir el token.
    return undefined;
  } finally {
    controller.abort();
  }
}

export function receiveRemoteStop({run: {uid, busId}, isCurrent, stop}: RemoteStopOptions) {
  let closed = false;
  let consumed = false;
  let checking = false;
  let latest: string | undefined;
  let unsubscribe: (() => void) | undefined;
  const active = () => !closed && isCurrent() && auth().currentUser?.uid === uid;
  const base = `/pilotoStop/${encodeURIComponent(busId)}`;
  const sdkPath = `/pilotoStop/${busId}`;
  let runId: string | null = null;

  const setTarget = async (available: boolean, allowed: () => boolean) => {
    const existing = await request(uid, `${base}/target`, allowed, {headers: {'X-Firebase-ETag': 'true'}});
    if (!runId || !existing?.etag || !allowed()) { return false; }
    const saved = existing.value as {runId?: unknown; pilotUid?: unknown; available?: unknown} | null;
    if (available ? saved !== null && saved.pilotUid !== uid
      : saved?.runId !== runId || saved.pilotUid !== uid || saved.available !== true) { return false; }
    // Ante un 412 no se repite ni se toma un ETag nuevo para esta operación.
    return Boolean(await request(uid, `${base}/target`, allowed, {
      method: 'PUT', headers: {'If-Match': existing.etag, 'Content-Type': 'application/json'},
      body: JSON.stringify({runId, pilotUid: uid, available}),
    }));
  };

  const verify = async (commandId: string) => {
    const startedAt = Date.now();
    const monotonicStart = monotonicNow();
    const response = await request(uid, `${base}/request`, active, {}, VERIFY_MS);
    const order = response?.value as {
      commandId?: unknown; runId?: unknown; pilotUid?: unknown; action?: unknown;
      issuedBy?: unknown; issuedAt?: unknown; expiresAt?: unknown;
    } | undefined;
    if (!order || order.commandId !== commandId || order.runId !== runId || order.pilotUid !== uid ||
        order.action !== 'STOP' || typeof order.issuedBy !== 'string' || !order.issuedBy ||
        typeof order.issuedAt !== 'number' || !Number.isFinite(order.issuedAt) ||
        typeof order.expiresAt !== 'number' || !Number.isFinite(order.expiresAt) || order.issuedAt >= order.expiresAt) { return; }
    // El servidor verifica emisor, destino y vigencia. Ambos relojes acotan el tiempo
    // hasta ejecutar y detectan saltos del reloj o una suspensión del dispositivo.
    const now = Date.now();
    const elapsed = now - startedAt;
    const monotonicElapsed = monotonicNow() - monotonicStart;
    if (!active() || latest !== commandId || elapsed < 0 || elapsed >= VERIFY_MS ||
        !Number.isFinite(monotonicElapsed) || monotonicElapsed < 0 || monotonicElapsed >= VERIFY_MS ||
        Math.abs(elapsed - monotonicElapsed) > 500 ||
        now >= order.expiresAt || order.expiresAt - now > 120000) { return; }
    consumed = true;
    const result = await stop(); // Toma la exclusión local sin otro await.
    if (!result || (result.localStopped && !result.publication)) { return; }
    const published = result.localStopped && (await result.publication) === true;
    const status = !result.localStopped ? 'stop_failed' : published ? 'confirmed' : 'publication_failed';
    // Puede llegar después de cerrar A: RTDB comprueba que la orden no fue sustituida.
    await request(uid, `${base}/ack`, () => true, {
      method: 'PUT', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({commandId, runId, status, recordedAt: {'.sv': 'timestamp'}}),
    });
  };

  const checkLatest = () => {
    if (!active() || consumed || checking || !latest) { return; }
    const commandId = latest;
    checking = true;
    verify(commandId).catch(() => {}).finally(() => {
      checking = false;
      if (latest !== commandId) { checkLatest(); }
    });
  };

  const setup = Promise.resolve().then(async () => {
    if (!active() || !isBusId(busId)) { return; }
    runId = database().ref(`${sdkPath}/target`).push().key;
    if (!runId || !ID.test(runId) || !(await setTarget(true, active)) || !active()) { return; }
    const signal = database().ref(`${sdkPath}/request/commandId`);
    const onSignal = (snapshot: FirebaseDatabaseTypes.DataSnapshot) => {
      if (!active() || consumed) { return; }
      const value: unknown = snapshot.val();
      const commandId = typeof value === 'string' && ID.test(value) ? value : undefined;
      if (commandId === latest) { return; }
      latest = commandId;
      checkLatest();
    };
    const detach = () => signal.off('value', onSignal);
    unsubscribe = detach;
    signal.on('value', onSignal, () => {
      latest = undefined; // La cancelación invalida también una lectura en vuelo.
    });
  }).catch(() => {});

  return (canRetire: () => boolean) => {
    if (closed) { return; }
    closed = true;
    // Invalidar de inmediato; el I/O y la retirada del SDK quedan fuera de DETENER.
    setup.then(async () => {
      try { unsubscribe?.(); } catch { /* El receptor ya no puede ejecutar. */ }
      unsubscribe = undefined;
      if (runId && canRetire()) { await setTarget(false, canRetire); }
    }).catch(() => {});
  };
}
