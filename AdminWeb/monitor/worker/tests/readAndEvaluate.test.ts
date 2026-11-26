import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSnapshot, validateTarget } from '../src/firebaseRtdb.ts';
import { toTrackingObservation } from '../src/toTrackingObservation.ts';
import worker, { readAndEvaluate } from '../src/index.ts';

const now = 1_800_000_000_000;
const target = { origin: 'http://127.0.0.1:9000', namespace: 'demo-el-burrito-i03i04' };
const auth = { getIdToken: async () => 'temporary-test-token' };
const env = {
  PULSO_LOCAL_ONLY: 'true', RTDB_ORIGIN: target.origin, RTDB_NAMESPACE: target.namespace,
  PUBLICATION_STALE_AFTER_MS: '180000', RECOVERY_CONFIRMATIONS_REQUIRED: '2', MAX_FUTURE_SKEW_MS: '5000',
  READ_TIMEOUT_MS: '1000',
};
const payload = { isActive: true, timestamp: now - 10_000, latitude: -12.05, longitude: -77.08, heading: 0, speed: 0 };
const root = (data: unknown) => ({ 'BUS-001': data });
const single = (result: Awaited<ReturnType<typeof readAndEvaluate>>) => result.buses[0]!;
const jsonFetch = (value: unknown) => async () => new Response(JSON.stringify(value));

describe('destino y cliente REST de solo lectura', () => {
  it('construye exclusivamente la lectura raíz y no sigue redirects', async () => {
    const result = await readSnapshot(target, auth, 1000, async (url, init) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, target.origin);
      assert.equal(parsed.pathname, '/ubicacion_buses.json');
      assert.equal(parsed.searchParams.get('ns'), target.namespace);
      assert.equal(parsed.searchParams.get('auth'), 'temporary-test-token');
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.body, undefined);
      return new Response(JSON.stringify(root(payload)));
    });
    assert.equal(result.status, 'ok');
    assert.ok(!JSON.stringify(result).includes('temporary-test-token'));
  });

  for (const origin of ['https://example.firebaseio.com', 'http://192.168.1.2:9000', 'http://127.0.0.1:9000/path', 'http://a:b@localhost:9000', 'http://localhost:9000/?auth=secret']) {
    it(`rechaza un destino no autorizado (${origin.split('?')[0]})`, () => {
      assert.throws(() => validateTarget({ ...target, origin }), /Invalid local RTDB configuration/);
    });
  }
  it('rechaza namespaces que no son de laboratorio', () => {
    assert.throws(() => validateTarget({ ...target, namespace: 'production' }));
  });
  for (const status of [401, 403, 302, 500]) {
    it(`maneja HTTP ${status} sin exponer cuerpo o credenciales`, async () => {
      const result = await readSnapshot(target, auth, 1000, async () => new Response('PRIVATE ERROR', { status }));
      assert.equal(result.status, 'unavailable');
      assert.equal(result.error, status === 401 || status === 403 ? 'access-denied' : status === 302 ? 'redirect-blocked' : 'http-error');
      assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    });
  }
  it('no consulta sin token ni acepta el bypass owner del emulador', async () => {
    for (const token of [null, '', 'owner']) {
      const result = await readSnapshot(target, { getIdToken: async () => token }, 1000, async () => { throw new Error('Must not fetch'); });
      assert.equal(result.error, 'authentication-unavailable');
    }
  });
  it('oculta errores del proveedor de credenciales y de red', async () => {
    const failedAuth = await readSnapshot(target, { getIdToken: async () => { throw new Error('SECRET'); } }, 1000, jsonFetch(root(payload)));
    const failedNetwork = await readSnapshot(target, auth, 1000, async () => { throw new Error('SECRET URL'); });
    assert.equal(failedAuth.error, 'authentication-unavailable');
    assert.equal(failedNetwork.error, 'network-error');
    assert.ok(!JSON.stringify([failedAuth, failedNetwork]).includes('SECRET'));
  });
  it('limita el tiempo también si fetch o el proveedor no atienden abort', async () => {
    const never = () => new Promise<never>(() => {});
    assert.equal((await readSnapshot(target, auth, 10, never)).error, 'timeout');
    assert.equal((await readSnapshot(target, { getIdToken: never }, 10, jsonFetch(root(payload)))).error, 'timeout');
  });
  for (const body of ['', '<html>invalid</html>', '[]', 'true', '"text"', '{"x":']) {
    it(`rechaza respuesta inválida ${JSON.stringify(body)}`, async () => {
      assert.equal((await readSnapshot(target, auth, 1000, async () => new Response(body))).error, 'invalid-response');
    });
  }
  it('limita el tamaño del cuerpo antes de parsearlo', async () => {
    const result = await readSnapshot(target, auth, 1000, async () => new Response('x'.repeat(20_000)));
    assert.equal(result.error, 'response-too-large');
  });
  it('maneja un cuerpo interrumpido sin afirmar datos disponibles', async () => {
    const result = await readSnapshot(target, auth, 1000, async () => new Response(new ReadableStream({
      start(controller) { controller.error(new Error('PRIVATE transport failure')); },
    })));
    assert.equal(result.error, 'invalid-response');
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  });
  it('aplica el timeout mientras espera el cuerpo, no solo las cabeceras', async () => {
    const result = await readSnapshot(target, auth, 10, async () => new Response(new ReadableStream({ start() {} })));
    assert.equal(result.error, 'timeout');
  });
});

describe('adaptación del contrato actual y evaluación', () => {
  it('solo acepta campos publicados y nunca inventa telemetría futura', () => {
    const adapted = toTrackingObservation({ ...payload, tripSessionId: 'unexpected', gpsFixTimestamp: now, stopEvidence: { stoppedAt: now } }, now);
    assert.deepEqual(adapted.observation.current, payload);
    assert.equal(adapted.observation.planned, undefined);
    assert.equal(adapted.observation.evaluatedAt, now);
  });
  it('conserva tipos incorrectos como desconocidos sin convertir strings a números', () => {
    const adapted = toTrackingObservation({ isActive: 'false', timestamp: '123', speed: null }, now);
    assert.deepEqual(adapted.observation.current, {});
    assert.deepEqual(adapted.invalidFields, ['isActive', 'timestamp', 'speed']);
  });
  it('distingue ruta vacía de fuente inaccesible y no evalúa buses nunca vigilados', async () => {
    const missing = await readAndEvaluate(env, { auth, fetchImpl: jsonFetch(null), now: () => now });
    assert.equal(missing.service.status, 'ok');
    assert.equal(missing.buses.length, 0);
    const denied = await readAndEvaluate(env, { auth, fetchImpl: async () => new Response('', { status: 403 }), now: () => now });
    assert.equal(denied.service.status, 'unavailable');
    assert.equal(denied.buses.length, 0);
    const inactive = await readAndEvaluate(env, { auth, fetchImpl: jsonFetch(root({ isActive: false })), now: () => now });
    assert.equal(inactive.service.status, 'ok');
    assert.equal(inactive.buses.length, 0);
  });
  it('publicación reciente no implica una medición GPS nueva', async () => {
    const result = await readAndEvaluate(env, { auth, fetchImpl: jsonFetch(root(payload)), now: () => now });
    assert.equal(single(result).evaluation.classification, 'active-publishing');
    assert.equal(single(result).evaluation.publication.ageMs, 10_000);
    assert.equal(single(result).evaluation.gpsMeasurement.state, 'unknown');
    assert.equal(single(result).evaluation.gpsMeasurement.fixAgeMs, null);
    assert.equal(single(result).continuity, 'not-persisted');
    assert.ok(!JSON.stringify(result).includes('-12.05'));
  });
  it('obtiene la interrupción del dominio, sin conservar estado entre ejecuciones', async () => {
    const stale = await readAndEvaluate(env, { auth, fetchImpl: jsonFetch(root({ ...payload, timestamp: now - 240_000 })), now: () => now });
    assert.equal(single(stale).evaluation.classification, 'active-publication-stale');
    const fresh = await readAndEvaluate(env, { auth, fetchImpl: jsonFetch(root(payload)), now: () => now });
    assert.equal(single(fresh).evaluation.classification, 'active-publishing');
    assert.equal(single(fresh).evaluation.recoveryState, 'none');
  });
  it('rechaza configuración antes de consultar y no revela valores', async () => {
    for (const override of [{ RTDB_ORIGIN: 'https://production.example' }, { RECOVERY_CONFIRMATIONS_REQUIRED: '0' }, { READ_TIMEOUT_MS: '0' }]) {
      await assert.rejects(readAndEvaluate({ ...env, ...override }, { auth, fetchImpl: async () => { assert.fail('Must not fetch'); } }), /Invalid local/);
    }
  });
  it('expone solo la entrada HTTP local y exige cabecera explícita', async () => {
    for (const request of [new Request('https://worker.example/evaluate'), new Request('http://127.0.0.1:8787/evaluate'), new Request('http://127.0.0.1:8787/evaluate', { headers: { 'X-Pulso-Local': '1', Origin: 'https://other.example' } })]) {
      const response = await worker.fetch(request, env);
      assert.equal(response.status, 403);
    }
    const headers = { 'X-Pulso-Local': '1' };
    assert.equal((await worker.fetch(new Request('http://127.0.0.1:8787/other', { headers }), env)).status, 404);
    assert.equal((await worker.fetch(new Request('http://127.0.0.1:8787/evaluate', { method: 'POST', headers }), env)).status, 405);
    assert.equal((await worker.fetch(new Request('http://127.0.0.1:8787/evaluate?url=x', { headers }), env)).status, 400);
    const response = await worker.fetch(new Request('http://127.0.0.1:8787/evaluate', { headers }), { ...env, RTDB_ORIGIN: 'https://production.example' });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  });
  it('la entrada programada no imprime configuración ni credenciales inválidas', async () => {
    const original = console.error;
    const messages: unknown[][] = [];
    console.error = (...args: unknown[]) => { messages.push(args); };
    try {
      await assert.rejects(worker.scheduled({} as ScheduledController, {
        ...env, PULSO_MEMORY: 'd1-local', PULSO_DB: {} as D1Database,
        RTDB_ORIGIN: 'https://production.example', FIREBASE_ID_TOKEN: 'PRIVATE TOKEN',
      }), { message: 'invalid-local-configuration' });
      assert.deepEqual(messages, [['{"error":"invalid-local-configuration"}']]);
    } finally {
      console.error = original;
    }
  });
});

describe('fronteras de seguridad e instalación aislada', () => {
  it('valida destino antes de autenticar y comprueba el límite exacto del cuerpo', async () => {
    for (const override of [
      { origin: 'http://127.0.0.1.evil.invalid' }, { origin: 'http://[::ffff:127.0.0.1]:9000' },
      { origin: 'https://localhost:9000' }, { namespace: 'demo-' },
    ]) {
      let authenticated = false;
      await assert.rejects(readSnapshot({ ...target, ...override }, {
        getIdToken: async () => { authenticated = true; return 'sentinel'; },
      }, 100, async () => assert.fail('No fetch allowed')), { message: 'Invalid local RTDB configuration' });
      assert.equal(authenticated, false);
    }
    for (const timeout of [0, -1, 30001, 1.5]) {
      await assert.rejects(readSnapshot(target, auth, timeout), { message: 'Invalid local read timeout' });
    }
    for (const size of [16384, 16385]) {
      const body = JSON.stringify({ pad: 'x'.repeat(size - 10) });
      assert.equal(Buffer.byteLength(body), size);
      const result = await readSnapshot(target, auth, 100, async () => new Response(body));
      assert.equal(result.status, size === 16384 ? 'ok' : 'unavailable');
      if (size === 16385) assert.equal(result.error, 'response-too-large');
    }
  });
  it('rechaza Origin nulo y solicitudes cross-site sin permitir lecturas', async () => {
    const headers: Record<string, string>[] = [{ Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }];
    for (const extra of headers) {
      const response = await worker.fetch(new Request('http://localhost/evaluate', {
        headers: { 'X-Pulso-Local': '1', ...extra },
      }), env);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: 'local-only' });
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
    }
  });
  it('mantiene dependencias de desarrollo y cron solo en el entorno local con memoria', async () => {
    const { readFile } = await import('node:fs/promises');
    const { URL: NodeURL } = await import('node:url');
    const load = async (path: string) => JSON.parse((await readFile(new NodeURL(path, import.meta.url), 'utf8'))
      .replace(/^\s*\/\/.*$/gm, ''));
    const pkg = await load('../package.json');
    const lock = await load('../package-lock.json');
    const config = await load('../wrangler.jsonc');
    assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['@cloudflare/workers-types', '@types/node', 'typescript', 'wrangler']);
    assert.equal(pkg.dependencies, undefined);
    assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (path) assert.equal((entry as { dev?: boolean }).dev, true);
    }
    assert.equal(pkg.scripts.dev, 'wrangler dev --local --ip 127.0.0.1 --port 8787 --test-scheduled');
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.equal(config.send_metrics, false);
    assert.equal(config.routes, undefined);
    assert.equal(config.triggers, undefined);
    assert.deepEqual(config.env['memory-local'].triggers.crons, ['* * * * *']);
    assert.equal(config.env['memory-local'].vars.PULSO_MEMORY, 'd1-local');
    assert.equal(config.env['memory-local'].vars.RTDB_MODE, 'local-authenticated');
    assert.equal(config.env['memory-local'].d1_databases[0].remote, false);
    assert.equal(config.dev.ip, '127.0.0.1');
  });
});

describe('lectura operativa pública explícita, sin red real', () => {
  const operative = {
    ...target, mode: 'operative-public' as const,
    origin: 'https://burritounmsm-default-rtdb.firebaseio.com/',
    namespace: 'burritounmsm-default-rtdb',
  };
  const operativeEnv = {
    ...env, RTDB_MODE: operative.mode, RTDB_ORIGIN: operative.origin, RTDB_NAMESPACE: operative.namespace,
    FIREBASE_ID_TOKEN: 'PRIVATE UNUSED TOKEN',
  };
  const noAuthentication = { getIdToken: async () => { assert.fail('Public mode must not obtain a token'); } };

  it('preserva el esquema exacto del diagnóstico local anterior', async () => {
    const result = await readAndEvaluate(env, { auth, now: () => now, fetchImpl: jsonFetch(null) });
    assert.deepEqual(Object.keys(result).sort(), ['authentication', 'buses', 'evaluatedAt', 'service']);
  });

  it('lee el snapshot raíz sin fijar una placa', async () => {
    let calls = 0;
    const result = await readSnapshot(operative, noAuthentication, 100, async (url, init) => {
      calls++;
      assert.equal(url, `${operative.origin}ubicacion_buses.json`);
      assert.equal(new URL(url).search, '');
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'manual');
      assert.deepEqual(init.headers, { Accept: 'application/json' });
      assert.equal(init.body, undefined);
      assert.equal(Object.hasOwn(init, 'credentials'), false);
      return new Response('null');
    });
    assert.deepEqual(result, { status: 'missing', data: null });
    assert.equal(calls, 1);
  });

  it('solo realiza GET al snapshot raíz, sin query ni proveedor de token', async () => {
    let calls = 0;
    const result = await readSnapshot(operative, noAuthentication, 1000, async (url, init) => {
      calls++;
      assert.equal(url, 'https://burritounmsm-default-rtdb.firebaseio.com/ubicacion_buses.json');
      assert.equal(new URL(url).search, '');
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.body, undefined);
      assert.deepEqual(init.headers, { Accept: 'application/json' });
      return new Response(JSON.stringify(root(payload)));
    });
    assert.equal(calls, 1);
    assert.equal(result.status, 'ok');
  });

  for (const override of [
    { mode: undefined }, { mode: 'unknown' }, { origin: 'http://burritounmsm-default-rtdb.firebaseio.com' },
    { origin: 'https://elburrito-staging-default-rtdb.firebaseio.com' },
    { origin: 'https://burritounmsm-default-rtdb.firebaseio.com.evil.invalid' },
    { origin: 'https://burritounmsm-default-rtdb.firebaseio.com:444' },
    { origin: 'https://burritounmsm-default-rtdb.firebaseio.com/other' },
    { origin: 'https://user:secret@burritounmsm-default-rtdb.firebaseio.com' },
    { origin: 'https://burritounmsm-default-rtdb.firebaseio.com/?ns=other' },
    { namespace: target.namespace },
  ]) {
    it(`rechaza configuración operativa alterada: ${JSON.stringify(override)}`, async () => {
      await assert.rejects(readSnapshot({ ...operative, ...override } as typeof operative, noAuthentication, 1000,
        async () => assert.fail('No network allowed')), /Invalid local RTDB configuration/);
    });
  }

  it('no sigue redirects ni reintenta con otra identidad o destino ante errores', async () => {
    for (const status of [302, 401, 403, 500]) {
      let calls = 0;
      const result = await readSnapshot(operative, noAuthentication, 1000, async () => {
        calls++;
        return new Response('PRIVATE ERROR', { status });
      });
      assert.equal(result.status, 'unavailable');
      assert.equal(calls, 1);
      assert.ok(!JSON.stringify(result).includes('PRIVATE'));
    }
  });

  it('conserva timeout, límite de respuesta y ausencia de datos en modo público', async () => {
    const timeout = await readSnapshot(operative, noAuthentication, 10, () => new Promise<never>(() => {}));
    assert.equal(timeout.error, 'timeout');
    const oversized = await readSnapshot(operative, noAuthentication, 1000, async () => new Response('x'.repeat(20_000)));
    assert.equal(oversized.error, 'response-too-large');
    const missing = await readAndEvaluate(operativeEnv, { auth: noAuthentication, fetchImpl: jsonFetch(null), now: () => now });
    assert.equal(missing.service.status, 'ok');
    assert.equal(missing.buses.length, 0);
  });

  it('identifica el modo público en el diagnóstico y no convierte publicación en GPS nuevo', async () => {
    const result = await readAndEvaluate(operativeEnv, { auth: noAuthentication, fetchImpl: jsonFetch(root(payload)), now: () => now });
    assert.equal(result.mode, 'operative-public');
    assert.equal(result.authentication, 'public-no-token');
    assert.equal(single(result).evaluation.classification, 'active-publishing');
    assert.equal(single(result).evaluation.gpsMeasurement.state, 'unknown');
    assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  });

  it('exige memoria local para el cron operativo y no activa rutas públicas', async () => {
    const originalError = console.error;
    const messages: unknown[][] = [];
    console.error = (...args: unknown[]) => { messages.push(args); };
    try {
      await assert.rejects(worker.scheduled({} as ScheduledController, operativeEnv), { message: 'memory-unavailable' });
      assert.deepEqual(messages, [['{"error":"memory-unavailable"}']]);
    } finally {
      console.error = originalError;
    }
    await assert.rejects(readAndEvaluate({ ...operativeEnv, RTDB_MODE: 'unknown' }, {
      auth: noAuthentication, fetchImpl: async () => assert.fail('No network allowed'),
    }), /Invalid local/);
  });

  it('la configuración operativa ya no fija una placa ni activa rutas públicas', async () => {
    const { readFile } = await import('node:fs/promises');
    const { URL: NodeURL } = await import('node:url');
    const config = JSON.parse((await readFile(new NodeURL('../wrangler.jsonc', import.meta.url), 'utf8'))
      .replace(/^\s*\/\/.*$/gm, ''));
    assert.equal(config.env.operative.vars.RTDB_MODE, 'operative-public');
    assert.equal(config.env.operative.vars.BUS_ID, undefined);
    assert.equal(config.env.operative.workers_dev, false);
    assert.equal(config.env.operative.preview_urls, false);
    assert.equal(config.env.operative.routes, undefined);
    assert.equal(config.env.operative.triggers, undefined);
  });
});
