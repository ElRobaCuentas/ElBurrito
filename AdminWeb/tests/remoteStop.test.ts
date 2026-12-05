import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchingAck, parseStopChannel, submitStop } from '../src/features/pulso/services/remoteStop.ts';

const now = 1_790_000_000_000;
const commandId = 'C'.repeat(20);
const target = { runId: 'A'.repeat(20), pilotUid: 'pilot', available: true };
const order = { commandId, runId: target.runId, pilotUid: target.pilotUid, expiresAt: now + 90_000 };
const channel = { target, request: null, ack: null };

function run(responses: (Response | Error)[], expected = target) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const result = submitStop({ origin: 'https://demo-stop.firebaseio.com', now: () => now, newId: () => commandId,
    getSession: () => ({ uid: 'admin', token: async () => 'token-ficticio' }),
    fetch: async (input, init) => {
      calls.push({ url: new URL(String(input)), init });
      const response = responses.shift();
      if (!(response instanceof Response)) throw response ?? new Error('Solicitud imprevista');
      return response;
    },
  }, 'BUS-01', { runId: expected.runId, pilotUid: expected.pilotUid }, new AbortController().signal);
  return { result, calls };
}

test('revalida el destino y emite solo STOP, con vencimiento de 90 segundos y sin usar el SDK para escribir', async () => {
  const { result, calls } = run([Response.json(channel), Response.json(null)]);
  assert.deepEqual(await result, { kind: 'sent', order });
  assert.deepEqual(calls.map(({ url, init }) => [url.pathname, init?.method]), [
    ['/pilotoStop/BUS-01.json', 'GET'], ['/pilotoStop/BUS-01/request.json', 'PUT'],
  ]);
  assert.equal(calls[1].url.searchParams.get('auth'), 'token-ficticio');
  assert.equal(calls[1].init?.redirect, 'error');
  assert.equal(calls[1].init?.cache, 'no-store');
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), {
    ...order, action: 'STOP', issuedBy: 'admin', issuedAt: { '.sv': 'timestamp' },
  });
});

test('no escribe con destino ausente, recorrido nuevo ni orden vigente, aunque tenga ACK de fallo', async () => {
  for (const [snapshot, kind] of [
    [null, 'unavailable'], [{ ...channel, target: { ...target, available: false } }, 'unavailable'],
    [{ ...channel, target: { ...target, runId: 'B'.repeat(20) } }, 'changed'],
    [{ ...channel, request: { ...order, action: 'STOP' }, ack: { ...order, status: 'stop_failed', recordedAt: now } }, 'pending'],
  ] as const) {
    const { calls, result } = run([Response.json(snapshot)]);
    assert.deepEqual(await result, { kind });
    assert.equal(calls.length, 1);
  }
});

test('una denegación concurrente del servidor no se reintenta', async () => {
  const { result, calls } = run([Response.json(channel), Response.json({}, { status: 401 })]);
  assert.deepEqual(await result, { kind: 'rejected' });
  assert.equal(calls.length, 2);
});

test('ante una respuesta de envío perdida, consulta el mismo commandId y nunca vuelve a emitir', async () => {
  const network = new Error('network');
  const first = run([Response.json(channel), network,
    Response.json({ ...channel, request: { ...order, action: 'STOP' } })]);
  assert.deepEqual(await first.result, { kind: 'sent', order });
  const second = run([Response.json(channel), network, network]);
  assert.deepEqual(await second.result, { kind: 'uncertain', order });
  for (const { calls } of [first, second]) assert.deepEqual(calls.map(call => call.init?.method), ['GET', 'PUT', 'GET']);
  assert.deepEqual(await run([network]).result, { kind: 'communication' });
});

test('el ACK debe coincidir en commandId y runId y conserva la distinción entre resultados', () => {
  const ack = (overrides: object) => parseStopChannel({ ack: { ...order, status: 'confirmed', recordedAt: now, ...overrides } }).ack;
  assert.equal(matchingAck(order, ack({ commandId: 'Z'.repeat(20) })), null);
  assert.equal(matchingAck(order, ack({ runId: 'Z'.repeat(20) })), null);
  for (const status of ['confirmed', 'publication_failed', 'stop_failed']) assert.equal(matchingAck(order, ack({ status })), status);
  assert.throws(() => ack({ status: 'unknown' }), /Invalid RTDB ACK/);
});
