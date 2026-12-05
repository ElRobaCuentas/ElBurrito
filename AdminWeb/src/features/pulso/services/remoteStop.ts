const id = (value: unknown): value is string => typeof value === 'string' && /^[-A-Za-z0-9_]{20}$/.test(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid RTDB record');
  return value as Record<string, unknown>;
};

export interface StopIdentity { runId: string; pilotUid: string }
export interface StopTarget extends StopIdentity { available: boolean }
export interface StopOrder extends StopIdentity { commandId: string; expiresAt: number }
export type AckStatus = 'confirmed' | 'stop_failed' | 'publication_failed';
interface StopAck { commandId: string; runId: string; status: AckStatus }
export interface StopChannel { target: StopTarget | null; request: StopOrder | null; ack: StopAck | null }

export function parseStopChannel(value: unknown): StopChannel {
  const channel = value === null ? {} : record(value);
  let target: StopTarget | null = null;
  let request: StopOrder | null = null;
  let ack: StopAck | null = null;
  if (channel.target != null) {
    const { runId, pilotUid, available } = record(channel.target);
    if (!id(runId) || !text(pilotUid) || typeof available !== 'boolean') throw new Error('Invalid RTDB target');
    target = { runId, pilotUid, available };
  }
  if (channel.request != null) {
    const { runId, pilotUid, commandId, expiresAt, action } = record(channel.request);
    if (!id(runId) || !text(pilotUid) || !id(commandId) || !time(expiresAt) || action !== 'STOP') throw new Error('Invalid RTDB order');
    request = { runId, pilotUid, commandId, expiresAt };
  }
  if (channel.ack != null) {
    const { runId, commandId, status, recordedAt } = record(channel.ack);
    if (!id(runId) || !id(commandId) || !time(recordedAt) ||
        (status !== 'confirmed' && status !== 'stop_failed' && status !== 'publication_failed')) throw new Error('Invalid RTDB ACK');
    ack = { runId, commandId, status };
  }
  return { target, request, ack };
}

export const sameStopTarget = (a: StopIdentity, b: StopIdentity) => a.runId === b.runId && a.pilotUid === b.pilotUid;
export const pendingStop = (channel: StopChannel, target: StopIdentity, now: number) =>
  channel.request !== null && sameStopTarget(channel.request, target) && channel.request.expiresAt > now;
export function matchingAck(order: StopOrder, ack: StopChannel['ack']): AckStatus | null {
  return ack && ack.commandId === order.commandId && ack.runId === order.runId ? ack.status : null;
}

export type StopSubmission =
  | { kind: 'unavailable' | 'changed' | 'pending' | 'rejected' | 'communication' }
  | { kind: 'sent' | 'uncertain'; order: StopOrder; ack?: AckStatus };

interface StopTransport {
  origin: string;
  namespace?: string;
  getSession: () => { uid: string; token: () => Promise<string> } | null;
  newId: () => string | null;
  now: () => number;
  fetch?: typeof fetch;
}

// REST evita la cola offline del SDK. La suscripción de la interfaz solo observa.
export async function submitStop(transport: StopTransport, busId: string, expected: StopIdentity,
  signal: AbortSignal): Promise<StopSubmission> {
  const session = transport.getSession();
  const confirmedAt = transport.now();
  const request = async (suffix = '', body?: object) => {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
    bounded.throwIfAborted();
    if (!session || transport.getSession()?.uid !== session.uid) throw new Error('Session changed');
    let abort = () => {};
    const token = await Promise.race([session.token(), new Promise<never>((_, reject) => {
      abort = () => reject(bounded.reason);
      bounded.addEventListener('abort', abort, { once: true });
    })]).finally(() => bounded.removeEventListener('abort', abort));
    bounded.throwIfAborted();
    if (!token || transport.getSession()?.uid !== session.uid) throw new Error('Session changed');
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(busId)) throw new Error('Invalid bus');
    const origin = new URL(transport.origin);
    const allowed = transport.namespace
      ? origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && /^demo-[a-z0-9-]+$/.test(transport.namespace)
      : origin.protocol === 'https:' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)?\.(?:firebaseio\.com|firebasedatabase\.app)$/.test(origin.hostname) && !origin.port;
    if (!allowed || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Invalid RTDB origin');
    const url = new URL(`/pilotoStop/${busId}${suffix}.json`, origin);
    if (transport.namespace) url.searchParams.set('ns', transport.namespace);
    url.searchParams.set('auth', token);
    return (transport.fetch ?? fetch)(url, {
      method: body ? 'PUT' : 'GET', signal: bounded, redirect: 'error', credentials: 'omit', cache: 'no-store',
      referrerPolicy: 'no-referrer', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  };
  const read = async () => {
    const response = await request();
    if (!response.ok) throw new Error('Channel read failed');
    return parseStopChannel(await response.json());
  };

  let order: StopOrder;
  try {
    // El diálogo fija la identidad; una lectura nueva no puede redirigir STOP a otro recorrido.
    const channel = await read();
    if (!channel.target?.available) return { kind: 'unavailable' };
    if (!sameStopTarget(channel.target, expected)) return { kind: 'changed' };
    const now = transport.now();
    if (!time(now) || !time(confirmedAt) || !session) return { kind: 'communication' };
    if (pendingStop(channel, expected, now)) return { kind: 'pending' };
    const commandId = transport.newId();
    if (!id(commandId)) return { kind: 'communication' };
    order = { ...expected, commandId, expiresAt: Math.trunc(confirmedAt) + 90_000 };
  } catch { return { kind: 'communication' }; }

  try {
    const response = await request('/request', { ...order, action: 'STOP', issuedBy: session.uid, issuedAt: { '.sv': 'timestamp' } });
    if (response.status === 200) return { kind: 'sent', order };
    if ([400, 401, 403, 404, 412].includes(response.status)) return { kind: 'rejected' };
  } catch { /* La escritura pudo llegar a Firebase aunque se perdiera la respuesta. */ }

  try {
    const channel = await read();
    const ack = matchingAck(order, channel.ack);
    if (ack || (channel.request?.commandId === order.commandId && sameStopTarget(channel.request, order))) {
      return { kind: 'sent', order, ...(ack ? { ack } : {}) };
    }
  } catch { /* No se reenvía el PUT ni se infiere un resultado. */ }
  return { kind: 'uncertain', order };
}
