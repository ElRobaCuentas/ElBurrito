import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CronoApiError, getCronoHistory, getCronoStatus, parseCronoHistory, parseCronoStatus,
  parseCronoStop, startCronoRun, stopCronoRun, toCronoApiError,
} from '../src/features/crono/services/crono_service.ts';
import { canStart, canStop, statusSignature } from '../src/features/crono/cronoPresentation.ts';
import { readCronoApiUrl } from '../src/shared/config/env.ts';

const runId = '0123456789abcdef0123456789abcdef';
const controlVersion = 'fedcba9876543210fedcba9876543210';
const sessionId = 'operativo-20261206T120000000000Z-abcdef12';
const signal = () => new AbortController().signal;

const run = {
  runId, mode: 'operativo', sessionId, startedAt: 1_000, endedAt: null, durationMs: null,
  telemetryInserted: 0, interruptions: 0, resumed: 0, retryInMs: null,
  validationStatus: 'pendiente', closure: 'open', failure: null, streamCloseFailed: false,
};
const status = {
  controlVersion, sampledAt: 1_000, state: 'running', streamState: 'connected',
  external_busy: false, run,
};
const history = {
  mode: 'operativo', database: 'available',
  sessions: [{
    sessionId, mode: 'operativo', startedAt: 1_000, endedAt: 2_000, durationMs: 1_000,
    validationStatus: 'aceptada', telemetryInserted: 2, interruptions: 0, resumed: 0,
    closure: 'confirmed', stoppedReason: 'stopped', streamCloseFailed: false,
  }],
};

const fetchOf = (body: unknown, statusCode = 200) =>
  (async () => Response.json(body, { status: statusCode })) as typeof fetch;

describe('servicio CRONO: contrato estricto', () => {
  it('acepta el contrato real y rechaza estados, versiones, tiempos y duraciones inválidas', () => {
    assert.deepEqual(parseCronoStatus(status), status);
    assert.deepEqual(parseCronoHistory(history, 'operativo'), history);
    assert.deepEqual(parseCronoStop({ runId, result: 'requested' }), { runId, result: 'requested' });
    for (const value of [null, {}, { ...status, controlVersion: 'ABC' }, { ...status, sampledAt: 0 },
      { ...status, state: 'unknown' }, { ...status, external_busy: 'no' },
      { ...status, run: { ...run, runId: 'short' } },
      { ...status, run: { ...run, startedAt: 2_000, endedAt: 1_000 } },
      { ...status, run: { ...run, closure: 'unknown' } }]) {
      assert.throws(() => parseCronoStatus(value), CronoApiError);
    }
    for (const value of [{ ...history, mode: 'experimental' }, { ...history, database: 'other' },
      { ...history, sessions: [history.sessions[0], history.sessions[0]] },
      { ...history, sessions: [{ ...history.sessions[0], durationMs: 999 }] },
      { ...history, sessions: [{ ...history.sessions[0], closure: 'bogus' }] }]) {
      assert.throws(() => parseCronoHistory(value, 'operativo'), CronoApiError);
    }
    assert.throws(() => parseCronoHistory({ ...history, sessions: Array.from({ length: 51 }, (_, i) =>
      ({ ...history.sessions[0], sessionId: `session-${i}` })) }, 'operativo'), CronoApiError);
  });

  it('consulta estado e historial con Bearer, sin cookies, caché, redirecciones ni cuerpo', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Response.json(url.includes('/sessions') ? history : status);
    }) as typeof fetch;
    await getCronoStatus(async () => 'token', signal(), fake, 'http://127.0.0.1:8790/api/crono/v1/');
    await getCronoHistory('operativo', async () => 'token', signal(), fake,
      'http://127.0.0.1:8790/api/crono/v1');
    assert.deepEqual(calls.map(call => call.url),
      ['http://127.0.0.1:8790/api/crono/v1/status',
        'http://127.0.0.1:8790/api/crono/v1/sessions?mode=operativo&limit=20']);
    for (const { init } of calls) {
      assert.deepEqual(init.headers, { Authorization: 'Bearer token' });
      assert.equal(init.method, 'GET');
      assert.equal(init.body, undefined);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.redirect, 'error');
    }
  });

  it('inicia y detiene con el cuerpo JSON exacto y la versión de control', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Response.json(url.endsWith('/stop') ? { runId, result: 'requested' } : status);
    }) as typeof fetch;
    await startCronoRun('experimental', controlVersion, async () => 'token', signal(), fake,
      'http://127.0.0.1:8790/api/crono/v1');
    await stopCronoRun(runId, async () => 'token', signal(), fake,
      'http://127.0.0.1:8790/api/crono/v1');
    assert.equal(calls[0].url, 'http://127.0.0.1:8790/api/crono/v1/runs');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.body, JSON.stringify({ mode: 'experimental', expectedControlVersion: controlVersion }));
    assert.deepEqual(calls[0].init.headers,
      { Authorization: 'Bearer token', 'Content-Type': 'application/json' });
    assert.equal(calls[1].url, `http://127.0.0.1:8790/api/crono/v1/runs/${runId}/stop`);
    assert.equal(calls[1].init.method, 'POST');
    assert.equal(calls[1].init.body, '{}');
  });

  it('rechaza versiones y run IDs inválidos antes de pedir token o hacer HTTP', async () => {
    let calls = 0;
    const fake = (async () => { calls += 1; return Response.json(status); }) as typeof fetch;
    await assert.rejects(startCronoRun('operativo', 'short', async () => 'token', signal(), fake), CronoApiError);
    await assert.rejects(stopCronoRun('short', async () => 'token', signal(), fake), CronoApiError);
    assert.equal(calls, 0);
  });

  it('sin sesión no llama a la API; distingue denegación, códigos del contrato y respuestas inválidas', async () => {
    let calls = 0;
    const base = 'http://127.0.0.1:8790/api/crono/v1';
    const fake = (async () => { calls += 1; return Response.json(status); }) as typeof fetch;
    await assert.rejects(getCronoStatus(async () => null, signal(), fake, base),
      (error: unknown) => error instanceof CronoApiError && error.denied && error.code === 'authentication_required');
    assert.equal(calls, 0);
    for (const [statusCode, body, code] of [
      [401, {}, 'authentication_required'],
      [403, {}, 'access_denied'],
      [409, { error: 'stale_version' }, 'stale_version'],
    ] as const) {
      await assert.rejects(getCronoStatus(async () => 'token', signal(), fetchOf(body, statusCode), base),
        (error: unknown) => error instanceof CronoApiError && error.code === code);
    }
    await assert.rejects(getCronoStatus(async () => 'token', signal(),
      (async () => new Response('<html>')) as typeof fetch, base),
      (error: unknown) => error instanceof CronoApiError && error.code === 'invalid_response');
    assert.equal(toCronoApiError(new Error('secret')).code, 'unavailable');
    assert.equal(toCronoApiError(new Error('secret')).message.includes('secret'), false);
  });

  it('solo se habilita con el perfil crono-local de desarrollo', () => {
    assert.equal(readCronoApiUrl(true, 'crono-local'), '/api/crono/v1');
    assert.equal(readCronoApiUrl(false, 'crono-local'), null);
    assert.equal(readCronoApiUrl(true, 'pulso-local'), null);
    assert.equal(readCronoApiUrl(true, 'development'), null);
  });

  it('calcula disponibilidad y firma de refresco sin inventar estados', () => {
    const idle = { ...status, state: 'idle', run: null };
    assert.equal(canStart(idle), true);
    assert.equal(canStop(idle), false);
    assert.equal(canStart({ ...idle, external_busy: true }), false);
    assert.equal(canStart({ ...idle, external_busy: null }), true);
    assert.equal(canStop(status), true);
    assert.equal(canStart(status), false);
    assert.notEqual(statusSignature(status), statusSignature({ ...status, state: 'stopping' }));
    assert.equal(statusSignature(status), statusSignature({ ...status, sampledAt: 9_999 }));
  });
});
