import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startBrowser } from './pulsoBrowser.ts';

// Pantalla y servicio reales; reloj y respuestas HTTP controlados, sin recursos remotos.
const entry = `
import '/src/index.css';
import { createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PulsoScreen } from '/src/features/pulso/screen/PulsoScreen.tsx';
import { firebaseAuth } from '/src/shared/config/firebase.ts';
await firebaseAuth.authStateReady();
let tokenReads = 0;
Object.defineProperty(firebaseAuth, 'currentUser', { get: () => ({ getIdToken: async () => 'session-' + (++tokenReads) }) });
const base = Date.now();
let offset = 0;
Date.now = () => base + offset;
const intervals = new Map();
let nextId = 0;
const realSetInterval = window.setInterval.bind(window);
const realClearInterval = window.clearInterval.bind(window);
window.setInterval = (callback, ms, ...args) => {
  if (ms !== 1000 && ms !== 60000) return realSetInterval(callback, ms, ...args);
  const id = --nextId;
  intervals.set(id, { callback, ms, next: offset + ms });
  return id;
};
window.clearInterval = id => { if (!intervals.delete(id)) realClearInterval(id); };
const requests = [];
const realFetch = window.fetch.bind(window);
window.fetch = (url, init) => {
  if (url !== '/api/pulso') return realFetch(url, init);
  return new Promise((resolve, reject) => {
    const request = { url, method: init.method, authorization: init.headers.Authorization, signal: init.signal, resolve, aborted: false };
    requests.push(request);
    init.signal.addEventListener('abort', () => {
      request.aborted = true;
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
};
const root = createRoot(document.getElementById('root'));
window.polling = {
  requests,
  mount: () => root.render(createElement(StrictMode, null, createElement(PulsoScreen))),
  leave: () => root.render(null),
  intervalCount: () => intervals.size,
  advance: ms => {
    const end = offset + ms;
    while (true) {
      const next = Math.min(...[...intervals.values()].map(timer => timer.next));
      if (next > end) break;
      offset = next;
      for (const timer of intervals.values()) if (timer.next === next) { timer.next += timer.ms; timer.callback(); }
    }
    offset = end;
  },
  respond: (index, status = 200, fresh = false, scenario = {}) => {
    const evaluatedAt = fresh ? Date.now() : base;
    const ageMs = Date.now() - evaluatedAt;
    requests[index].resolve(Response.json({
      service: { status: scenario.check?.sourceStatus === 'unavailable' ? 'unavailable' : 'ok',
        evaluatedAt, ageMs, staleAfterMs: 180000,
        activeBuses: scenario.state?.declaredActive === false || scenario.state?.declaredActive === null ? [] : ['POLLING-TEST'], invalidBuses: [], ...scenario.service },
      buses: [{ busId: 'POLLING-TEST',
        observedState: { classification: 'active-publishing', monitoringActive: true, declaredActive: true,
          publicationTimestamp: evaluatedAt, observedTripStartedAt: base - 2700000, ...scenario.state },
        lastCheck: { evaluatedAt, ageMs, staleAfterMs: 180000, freshness: ageMs > 180000 ? 'old' : 'recent', sourceStatus: 'ok', ...scenario.check },
        activeIncidents: scenario.busIncidents ?? [], recentIncidents: [],
      }],
      activeIncidents: [], recentIncidents: [],
      ...scenario.data,
    }, { status }));
  },
};
window.polling.mount();
`;
let vite: Awaited<ReturnType<typeof createServer>>;
let browser: Awaited<ReturnType<typeof startBrowser>>;
const exceptions: string[] = [];
const includes = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
async function count() { return browser.evaluate('window.polling.requests.length'); }
async function respond(index: number, status = 200, fresh = false) {
  await browser.evaluate(`window.polling.respond(${index}, ${status}, ${fresh})`);
  await browser.waitFor('!![...document.querySelectorAll("button")].find(b => b.textContent === "Actualizar" && !b.disabled)');
}
async function refresh() {
  await browser.evaluate('[...document.querySelectorAll("button")].find(b => b.textContent === "Actualizar").click()');
}
before(async () => {
  vite = await createServer({ mode: 'pulso-local', appType: 'custom', server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error', plugins: [{ name: 'pulso-polling-test',
      resolveId(id) { if (id === '/pulso-polling-entry.ts') return '\0pulso-polling-entry'; },
      load(id) { if (id === '\0pulso-polling-entry') return entry; },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== '/polling-test') return next();
          void server.transformIndexHtml('/polling-test', '<div id="root"></div><script type="module" src="/pulso-polling-entry.ts"></script>')
            .then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
        });
      },
    }] });
  await vite.listen();
  const address = vite.httpServer!.address();
  assert.ok(address && typeof address !== 'string');
  browser = await startBrowser();
  browser.on('Runtime.exceptionThrown', event => exceptions.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text));
  browser.on('Fetch.requestPaused', event => {
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(event.request.url).hostname);
    void browser.send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
      requestId: event.requestId, ...(!local ? { errorReason: 'BlockedByClient' } : {}),
    });
  });
  await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${address.port}/polling-test` });
  await browser.waitFor('window.polling?.requests.length === 1');
});
after(async () => { await browser?.close(); await vite?.close(); });

describe('PULSO: refresco en navegador con reloj controlado y StrictMode', () => {
  it('consulta al entrar y a los 60 segundos sin desmontar datos ni solapar consultas', async () => {
    assert.ok(await browser.evaluate(includes('Cargando PULSO…')));
    await respond(0);
    assert.ok(await browser.evaluate(includes('45 min')));
    await browser.evaluate('window.summaryCard = document.querySelector(".pulso-summary .card"); window.polling.advance(59999)');
    assert.equal(await count(), 1);
    await browser.evaluate('window.polling.advance(1)');
    await browser.waitFor('window.polling.requests.length === 2');
    await browser.waitFor(includes('46 min'));
    assert.equal(await browser.evaluate('window.summaryCard === document.querySelector(".pulso-summary .card")'), true);
    assert.equal(await browser.evaluate(includes('Cargando PULSO…')), false);
    assert.ok(await browser.evaluate(includes('Consultando…')));
    await browser.evaluate('window.polling.advance(120000); document.querySelector("button").click()');
    assert.equal(await count(), 2);
    await respond(1);
    assert.ok(await browser.evaluate(includes('48 min')));
  });
  it('el botón comparte la consulta, conserva datos antiguos y no reinicia su antigüedad', async () => {
    await browser.evaluate('window.polling.advance(60000)');
    await browser.waitFor('window.polling.requests.length === 3');
    await respond(2);
    assert.ok(await browser.evaluate(includes('45 min (hasta la última comprobación guardada)')));
    assert.ok(await browser.evaluate(includes('Datos antiguos:')));
    assert.equal(await browser.evaluate(includes('Revisión reciente')), false);
    await refresh();
    await browser.waitFor('window.polling.requests.length === 4');
    assert.ok(await browser.evaluate(includes('Datos antiguos:')));
    assert.equal(await browser.evaluate('window.summaryCard === document.querySelector(".pulso-summary .card")'), true);
    await respond(3);
    assert.ok(await browser.evaluate(includes('Datos antiguos:')));
  });
  it('un error conserva la edad y advierte que los datos no se actualizaron; luego se recupera', async () => {
    await refresh();
    await browser.waitFor('window.polling.requests.length === 5');
    await respond(4, 503);
    assert.ok(await browser.evaluate(includes('Error de consulta')));
    assert.ok(await browser.evaluate(includes('no se pudo confirmar si hay comprobaciones nuevas')));
    assert.ok(await browser.evaluate(includes('Datos antiguos:')));
    await browser.evaluate('window.polling.advance(60000)');
    await browser.waitFor('window.polling.requests.length === 6');
    await respond(5, 200, true);
    assert.equal(await browser.evaluate(includes('Error de consulta')), false);
    assert.equal(await browser.evaluate(includes('Datos antiguos:')), false);
    assert.ok(await browser.evaluate(includes('Revisión reciente')));
    await refresh();
    await browser.waitFor('window.polling.requests.length === 7');
    await respond(6, 503);
    assert.ok(await browser.evaluate(includes('hasta la última comprobación guardada')));
    assert.equal(await browser.evaluate(includes('Revisión reciente')), false);
    assert.ok(await browser.evaluate(includes('Última revisión guardada')));
  });
  it('una denegación retira los datos y una consulta posterior reutiliza la sesión', async () => {
    await refresh();
    await browser.waitFor('window.polling.requests.length === 8');
    await respond(7, 403);
    assert.ok(await browser.evaluate(includes('Acceso denegado')));
    assert.equal(await browser.evaluate('!!document.querySelector(".pulso-summary")'), false);
    await refresh();
    await browser.waitFor('window.polling.requests.length === 9');
    await respond(8);
    assert.ok(await browser.evaluate(includes('Datos antiguos:')));
    const requests = await browser.evaluate('window.polling.requests.map(({url, method, authorization}) => ({url, method, authorization}))');
    assert.ok(requests.every((r: { url: string; method: string; authorization: string }) =>
      r.url === '/api/pulso' && r.method === 'GET' && /^Bearer session-\d+$/.test(r.authorization)));
    assert.equal(new Set(requests.map((r: { authorization: string }) => r.authorization)).size, requests.length);
  });
  it('salir aborta la consulta, limpia temporizadores e ignora respuestas tardías; volver consulta una sola vez', async () => {
    await refresh();
    await browser.waitFor('window.polling.requests.length === 10');
    await browser.evaluate('window.polling.leave()');
    await browser.waitFor('window.polling.intervalCount() === 0');
    assert.equal(await browser.evaluate('window.polling.requests[9].aborted'), true);
    await browser.evaluate('window.polling.respond(9); window.polling.advance(180000)');
    assert.equal(await count(), 10);
    assert.equal(await browser.evaluate('document.getElementById("root").textContent'), '');
    await browser.evaluate('window.polling.mount()');
    await browser.waitFor('window.polling.requests.length === 11');
    assert.equal(await browser.evaluate('window.polling.intervalCount()'), 2);
    await respond(10);
    assert.deepEqual(exceptions, []);
  });
  it('la advertencia de antigüedad aparece aunque fallen consultas y la siguiente siga pendiente', async () => {
    await refresh();
    await browser.waitFor('window.polling.requests.length === 12');
    await respond(11, 200, true);
    assert.ok(await browser.evaluate(includes('Revisión reciente')));
    await refresh();
    await browser.waitFor('window.polling.requests.length === 13');
    await respond(12, 503);
    await browser.evaluate('window.polling.advance(181000)');
    await browser.waitFor(includes('Datos antiguos:'));
    assert.ok(await browser.evaluate(includes('Error de consulta')));
    assert.equal(await count(), 14);
    assert.equal(await browser.evaluate(includes('Revisión reciente')), false);
    await browser.evaluate('window.polling.leave()');
    await browser.waitFor('window.polling.intervalCount() === 0');
    assert.deepEqual(exceptions, []);
  });
  it('presenta los estados operativos sin confundir recorrido, conexión y antigüedad, también en móvil', async t => {
    const evidence = await mkdtemp(path.join(tmpdir(), 'opencode/pulso-redesign-'));
    let previousRequests = await count();
    await browser.evaluate('window.polling.mount()');
    const scenarios = [
      { name: 'inactive', state: { classification: 'inactive-unconfirmed', monitoringActive: false, declaredActive: false, observedTripStartedAt: null }, busIncidents: [{ id: 'pending', kind: 'tracking-interrupted', openedAt: 1000, updatedAt: 1000, closedAt: null, closeReason: null, durationMs: null }], title: 'Bus fuera de recorrido' },
      { name: 'active', state: { classification: 'active-publishing' }, title: 'Seguimiento funcionando' },
      { name: 'interrupted', state: { classification: 'active-publication-stale' }, title: 'Seguimiento interrumpido' },
      { name: 'recovering', state: { classification: 'recovering-pending' }, title: 'Seguimiento en recuperación' },
      { name: 'recovered', state: { classification: 'recovering-confirmed' }, title: 'Recuperación confirmada' },
      { name: 'unavailable', state: { classification: 'source-unavailable', declaredActive: null }, check: { sourceStatus: 'unavailable' }, title: 'Estado del recorrido sin confirmar' },
      { name: 'missing', state: { classification: 'insufficient-data', declaredActive: null, observedTripStartedAt: null }, check: { sourceStatus: 'missing' }, title: 'Información del recorrido incompleta' },
      { name: 'invalid-snapshot', service: { status: 'invalid', activeBuses: [] }, title: 'Último estado: Seguimiento funcionando' },
    ];
    for (const [i, scenario] of scenarios.entries()) {
      if (i) await refresh();
      await browser.waitFor(`window.polling.requests.length === ${++previousRequests}`);
      await browser.evaluate(`window.polling.respond(window.polling.requests.length - 1, 200, true, ${JSON.stringify(scenario)})`);
      await browser.waitFor(includes(scenario.title));
      await browser.waitFor('!![...document.querySelectorAll("button")].find(b => b.textContent === "Actualizar" && !b.disabled)');
      assert.deepEqual(await browser.evaluate('[...document.querySelectorAll(".pulso-screen h2")].filter(h => h.getClientRects().length).map(h => h.textContent)'), ['Estado del recorrido POLLING-TEST', 'Estado de PULSO', 'Incidentes', 'Historial de recorridos']);
      if (scenario.name === 'inactive') {
        assert.equal(await browser.evaluate(includes('No aplica')), false);
        assert.equal(await browser.evaluate(includes('Tiempo de recorrido')), false);
        assert.ok(await browser.evaluate(includes('No se esperan nuevas ubicaciones.')));
        await browser.evaluate('document.querySelector(".pulso-technical summary").click()');
        assert.ok(await browser.evaluate(includes('Finalización no confirmada')));
        await browser.evaluate('document.querySelector(".pulso-technical summary").click()');
      }
      if (scenario.name === 'unavailable') {
        assert.ok(await browser.evaluate(includes('Revisión con fallo de conexión')));
        assert.equal(await browser.evaluate(includes('Revisión reciente')), false);
        assert.equal(await browser.evaluate(includes('Bus fuera de recorrido')), false);
      }
      if (scenario.name === 'missing') {
        assert.ok(await browser.evaluate(includes('Inicio no determinado')));
        assert.equal(await browser.evaluate(includes('Tiempo de recorrido')), false);
        assert.ok(await browser.evaluate(includes('Revisión reciente')));
      }
      if (scenario.name === 'invalid-snapshot') {
        assert.ok(await browser.evaluate(includes('Recorridos activos en la última revisión')));
        assert.ok(await browser.evaluate(includes('Sin confirmar')));
        assert.ok(await browser.evaluate(includes('hasta la última comprobación guardada')));
      }
      for (const width of [1280, 360]) {
        await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await browser.waitFor(`window.innerWidth === ${width}`);
        assert.ok(await browser.evaluate('document.documentElement.scrollWidth <= window.innerWidth'));
        const image = await browser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
        await writeFile(path.join(evidence, `${scenario.name}-${width}.png`), Buffer.from(image.data, 'base64'));
      }
    }
    await browser.evaluate('window.polling.leave()');
    await browser.waitFor('window.polling.intervalCount() === 0');
    assert.deepEqual(exceptions, []);
    t.diagnostic(`Capturas del rediseño: ${evidence}`);
  });
  it('muestra solo buses activos o pendientes, y conserva el historial de los ocultos', async t => {
    const at = 1_800_000_000_000;
    const open = { id: 'open', kind: 'tracking-interrupted', openedAt: at, updatedAt: at,
      closedAt: null, closeReason: null, durationMs: null };
    const closed = { ...open, id: 'closed', closedAt: at + 1000, updatedAt: at + 1000,
      closeReason: 'tracking-inactive', durationMs: 1000 };
    const state = { classification: 'inactive-unconfirmed', monitoringActive: false, declaredActive: false,
      publicationTimestamp: at, observedTripStartedAt: null };
    const lastCheck = { evaluatedAt: at + 1000, ageMs: 0, staleAfterMs: 180000, freshness: 'recent', sourceStatus: 'ok' };
    const bus = (busId: string, overrides = {}) => ({ busId, observedState: state, lastCheck,
      activeIncidents: [], recentIncidents: [], ...overrides });
    const service = { status: 'ok', evaluatedAt: at + 1000, ageMs: 0, staleAfterMs: 180000,
      activeBuses: ['ACTIVO', 'OTRO'], invalidBuses: [] };
    const data = { service, trips: [{ id: 'trip', busId: 'ARCHIVADO', startedAt: at, endedAt: at + 1000,
      durationMs: 1000, incidentCount: 0 }], buses: [bus('ACTIVO'), bus('OTRO'),
      bus('VIGILADO', { observedState: { ...state, monitoringActive: true } }),
      bus('PENDIENTE', { activeIncidents: [open] }), bus('ANTIGUO', { recentIncidents: [closed] })],
      activeIncidents: [{ ...open, busId: 'PENDIENTE' }], recentIncidents: [{ ...closed, busId: 'ANTIGUO' }] };
    let next = await count();
    await browser.evaluate('window.polling.mount()');
    await browser.waitFor(`window.polling.requests.length === ${next + 1}`);
    await browser.evaluate(`window.polling.respond(${next++}, 200, true, ${JSON.stringify({ data })})`);
    await browser.waitFor(includes('Anomalía: más de un bus marcado como activo'));
    const headings = await browser.evaluate('[...document.querySelectorAll(".pulso-summary h2")].map(h => h.textContent)');
    assert.deepEqual(headings, ['Estado del recorrido ACTIVO', 'Estado del recorrido OTRO',
      'Estado del recorrido VIGILADO', 'Estado del recorrido PENDIENTE', 'Estado de PULSO']);
    assert.ok(await browser.evaluate(includes('Bus ARCHIVADO')));
    await browser.evaluate(`(() => { const select = document.querySelector('#pulso-trip-class'); select.value = 'Parcial'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await browser.waitFor(includes('Sin coincidencias'));
    await browser.evaluate('document.querySelector(\'[aria-controls="pulso-incident-history"]\').click()');
    await browser.waitFor(includes('Bus ANTIGUO'));
    assert.ok(await browser.evaluate(includes('Anomalía: más de un bus marcado como activo')));
    assert.ok(await browser.evaluate(includes('Incidentes activos')));
    await browser.evaluate('document.querySelector(\'[aria-controls="pulso-trips"]\').click()');
    assert.ok(await browser.evaluate(includes('Sin coincidencias')));
    await browser.evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Limpiar filtros').click()`);
    await browser.waitFor(includes('Bus ARCHIVADO'));
    assert.equal(await browser.evaluate(includes('Hay 2 recorridos activos')), false);
    const evidence = await mkdtemp(path.join(tmpdir(), 'opencode/pulso-history-'));
    for (const width of [1280, 360]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await browser.waitFor(`window.innerWidth === ${width}`);
      assert.ok(await browser.evaluate('document.documentElement.scrollWidth <= window.innerWidth'));
      const image = await browser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      await writeFile(path.join(evidence, `trips-${width}.png`), Buffer.from(image.data, 'base64'));
    }
    t.diagnostic(`Capturas del historial: ${evidence}`);

    await browser.waitFor('!![...document.querySelectorAll("button")].find(b => b.textContent === "Actualizar" && !b.disabled)');
    await refresh();
    await browser.waitFor(`window.polling.requests.length === ${next + 1}`);
    const idle = { ...data, service: { ...service, activeBuses: [] }, buses: [data.buses[4]], activeIncidents: [] };
    await browser.evaluate(`window.polling.respond(${next}, 200, true, ${JSON.stringify({ data: idle })})`);
    await browser.waitFor(includes('Sin recorridos activos'));
    assert.deepEqual(await browser.evaluate('[...document.querySelectorAll(".pulso-summary h2")].map(h => h.textContent)'), ['Estado de PULSO']);
    await browser.evaluate('document.querySelector(\'[aria-controls="pulso-incident-history"]\').click()');
    assert.ok(await browser.evaluate(includes('Bus ANTIGUO')));
    await browser.evaluate('window.polling.leave()');
    await browser.waitFor('window.polling.intervalCount() === 0');
  });
});
