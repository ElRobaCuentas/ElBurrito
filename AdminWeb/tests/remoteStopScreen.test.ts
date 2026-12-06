import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createServer } from 'vite';
import { startBrowser } from './pulsoBrowser.ts';

const entry = `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { PulsoScreen } from '/src/features/pulso/screen/PulsoScreen.tsx';
let now = Date.now();
Date.now = () => now;
const target = {available: true, runId: 'A'.repeat(20), pilotUid: 'pilot'};
const listeners = new Map();
let visible = true;
let channel = null;
let trips;
const writes = [];
window.stopTest = {
  listen(path, cb, denied) {
    listeners.set(path, { cb, denied });
    cb({ val: () => path === '.info/connected' ? true : path === '.info/serverTimeOffset' ? 0 : channel });
    return () => listeners.delete(path);
  },
  publish(value) { channel = value; listeners.get('/pilotoStop/BUS-01')?.cb({ val: () => value }); },
  deny() { listeners.get('/pilotoStop/BUS-01')?.denied(); },
  target,
  writes,
  hide() { visible = false; },
  setTrips(value) { trips = value; },
  advance(ms) { now += ms; },
};
window.fetch = async (url, init) => {
  if (url === '/api/pulso') {
    return Response.json({ service: { status: 'ok', evaluatedAt: now, ageMs: 0, staleAfterMs: 180000,
      activeBuses: visible ? ['BUS-01'] : [], invalidBuses: [] }, buses: visible ? [{ busId: 'BUS-01',
        observedState: { classification: 'active-publishing', monitoringActive: true, declaredActive: true, publicationTimestamp: now },
        lastCheck: { evaluatedAt: now, ageMs: 0, staleAfterMs: 180000, freshness: 'recent', sourceStatus: 'ok' },
        activeIncidents: [], recentIncidents: [] }] : [], activeIncidents: [], recentIncidents: [], trips });
  }
  const path = new URL(url).pathname;
  if (path === '/pilotoStop/BUS-01.json' && init.method === 'GET') return Response.json(channel);
  if (path === '/pilotoStop/BUS-01/request.json' && init.method === 'PUT') {
    const order = JSON.parse(init.body);
    writes.push(order);
    window.stopTest.publish({ ...channel, request: order });
    return Response.json(order);
  }
  throw new Error('Solicitud inesperada: ' + path);
};
createRoot(document.getElementById('root')).render(createElement(PulsoScreen));
`;

const config = `export const firebaseConfig = { databaseURL: 'https://demo-stop.firebaseio.com' };
export const firebaseAuth = { currentUser: { uid: 'admin', getIdToken: async () => 'token-ficticio' } };
export const firebaseDatabase = {};`;
const database = `export const ref = (_db, path) => path;
export const push = () => ({ key: 'C'.repeat(20) });
export const onValue = (path, cb, denied) => window.stopTest.listen(path, cb, denied);`;

let vite: Awaited<ReturnType<typeof createServer>>;
let browser: Awaited<ReturnType<typeof startBrowser>>;
const button = (label: string) => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
const click = (label: string) => browser.evaluate(`${button(label)}.click()`);
const shows = (message: string) => browser.waitFor(`document.body.innerText.includes(${JSON.stringify(message)})`);

before(async () => {
  vite = await createServer({ mode: 'pulso-local', appType: 'custom', logLevel: 'error', server: { host: '127.0.0.1', port: 0 },
    plugins: [{ name: 'remote-stop-test', enforce: 'pre',
      resolveId(id, importer) {
        if (id === '/remote-stop-entry.ts') return '\0remote-stop-entry';
        if (id.includes('shared/config/firebase')) return '\0remote-stop-config';
        if (id === 'firebase/database' && importer?.endsWith('/RemoteStopControl.tsx')) return '\0remote-stop-database';
      },
      load(id) {
        return id === '\0remote-stop-entry' ? entry : id === '\0remote-stop-config' ? config : id === '\0remote-stop-database' ? database : undefined;
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== '/remote-stop-test') return next();
          void server.transformIndexHtml('/remote-stop-test', '<div id="root"></div><script type="module" src="/remote-stop-entry.ts"></script>')
            .then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
        });
      },
    }],
  });
  await vite.listen();
  const address = vite.httpServer?.address();
  assert.ok(address && typeof address !== 'string');
  browser = await startBrowser();
});
beforeEach(async () => {
  const address = vite.httpServer?.address();
  assert.ok(address && typeof address !== 'string');
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${address.port}/remote-stop-test` });
  await shows('Sin destinatario disponible para detención remota.');
});
after(async () => { await browser?.close(); await vite?.close(); });

test('la tarjeta exige confirmar, retiene el resultado al desaparecer e ignora ACK ajenos o antiguos', async () => {
  await shows('Sin destinatario disponible para detención remota.');
  await browser.waitFor(`${button('Detener recorrido')}?.disabled === true`);
  await browser.evaluate('window.stopTest.publish({target: window.stopTest.target})');
  await browser.waitFor(`${button('Detener recorrido')}?.disabled === false`);
  await click('Detener recorrido');
  await shows('Confirma que el bus BUS-01 terminó su jornada.');
  await click('Cancelar');
  assert.equal(await browser.evaluate('window.stopTest.writes.length'), 0);

  await click('Detener recorrido');
  await browser.evaluate("window.stopTest.publish({target: {...window.stopTest.target, runId: 'B'.repeat(20)}})");
  await click('Enviar orden de detención');
  await shows('El recorrido cambió.');
  assert.equal(await browser.evaluate('window.stopTest.writes.length'), 0);

  await click('Detener recorrido');
  await click('Enviar orden de detención');
  await shows('Orden enviada · Esperando confirmación de PILOTO.');
  await browser.waitFor(`${button('Detener recorrido')}?.disabled === true`);
  assert.equal(await browser.evaluate('window.stopTest.writes.length'), 1);
  await browser.evaluate(`window.stopTest.publish({target: {...window.stopTest.target, runId: 'B'.repeat(20)},
    ack: { ...window.stopTest.writes[0], commandId: 'Z'.repeat(20), status: 'confirmed', recordedAt: Date.now() }})`);
  await shows('Orden enviada · Esperando confirmación de PILOTO.');
  await browser.evaluate('window.stopTest.advance(90001)');
  await shows('Orden vencida · El plazo de ejecución terminó sin confirmación. Aún puede llegar una confirmación tardía.');

  await browser.evaluate('window.stopTest.hide()');
  await click('Actualizar');
  await browser.waitFor('document.querySelector(".pulso-command h2")?.textContent === "Detención remota BUS-01"');
  await browser.evaluate(`window.stopTest.publish({ack: {
    ...window.stopTest.writes[0], status: 'confirmed', recordedAt: Date.now() }})`);
  await shows('Parada ejecutada por PILOTO · Firebase confirmado.');
  await browser.evaluate('window.stopTest.deny()');
  await shows('Canal privado de Firebase no disponible.');
  await shows('Parada ejecutada por PILOTO · Firebase confirmado.');
});

test('el historial coexiste con la detención remota y distingue ausencia, null y vacío', async () => {
  await shows('Historial no disponible'); // API anterior sin trips.
  await browser.evaluate('window.stopTest.publish({target: window.stopTest.target})');
  await browser.waitFor(`${button('Detener recorrido')}?.disabled === false`);
  for (const [value, message] of [
    [null, 'Historial no disponible'],
    [[], 'Sin recorridos cerrados registrados'],
    [[{ id: 'closed-trip', busId: 'BUS-02', startedAt: 1_800_000_000_000, endedAt: 1_800_000_060_000,
      durationMs: 60_000, incidentCount: 0 }], 'Recorridos cerrados'],
  ] as const) {
    await browser.evaluate(`window.stopTest.setTrips(${JSON.stringify(value)})`);
    await click('Actualizar');
    await browser.waitFor(`${button('Actualizar')}?.disabled === false`);
    await shows(message);
    await browser.waitFor(`${button('Detener recorrido')}?.disabled === false`);
  }
  await click('Detalle');
  await shows('Bus BUS-02');
  const tabs = await browser.evaluate<string[]>(`[...document.querySelectorAll('.pulso-history-tabs button')].map(b => b.textContent.trim())`);
  assert.deepEqual(tabs, ['Recorridos', 'Incidentes']);
  assert.equal(await browser.evaluate('!!document.querySelector(".pulso-stop") && !!document.querySelector("#pulso-trips")'), true);
});

for (const [field, value] of [['runId', 'B'.repeat(20)], ['pilotUid', 'otro-piloto']]) {
  test(`conserva la confirmación al quedar inactivo y la elimina cuando cambia ${field}`, async () => {
    const confirmation = 'Parada ejecutada por PILOTO · Firebase confirmado.';
    await browser.evaluate('window.stopTest.publish({target: window.stopTest.target})');
    await browser.waitFor(`${button('Detener recorrido')}?.disabled === false`);
    await click('Detener recorrido');
    await click('Enviar orden de detención');
    await shows('Orden enviada · Esperando confirmación de PILOTO.');
    await browser.evaluate(`{
      const order = window.stopTest.writes[0];
      window.stopTest.confirmed = {target: {...window.stopTest.target, available: false}, request: order,
        ack: {...order, status: 'confirmed', recordedAt: Date.now()}};
      window.stopTest.publish(window.stopTest.confirmed);
      window.stopTest.hide();
    }`);
    await click('Actualizar');
    await browser.waitFor('document.querySelector(".pulso-command h2")?.textContent === "Detención remota BUS-01"');
    await shows(confirmation);

    const showsConfirmation = `document.body.innerText.includes(${JSON.stringify(confirmation)})`;
    await browser.evaluate(`window.stopTest.publish({...window.stopTest.confirmed,
      target: {...window.stopTest.target, [${JSON.stringify(field)}]: ${JSON.stringify(value)}}})`);
    await browser.waitFor(`!${showsConfirmation}`);
    await browser.evaluate('window.stopTest.deny()');
    await browser.waitFor('!document.querySelector(".pulso-stop")');
    assert.equal(await browser.evaluate(showsConfirmation), false);
  });
}
