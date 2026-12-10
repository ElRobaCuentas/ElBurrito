import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'vite';
import { startBrowser } from './pulsoBrowser.ts';

const controlVersion = 'fedcba9876543210fedcba9876543210';
const runId = '0123456789abcdef0123456789abcdef';
const sessionId = 'operativo-20261206T120000000000Z-abcdef12';
const startedAt = 1_000;
const idle = {
  controlVersion, sampledAt: startedAt, state: 'idle', streamState: 'disconnected',
  external_busy: false, run: null,
};
const active = {
  ...idle, state: 'running', streamState: 'connected', sampledAt: startedAt + 1,
  run: { runId, mode: 'operativo', sessionId, startedAt, endedAt: null, durationMs: null,
    telemetryInserted: 2, interruptions: 0, resumed: 0, retryInMs: null,
    validationStatus: 'pendiente', closure: 'open', failure: null, streamCloseFailed: false },
};
const stopping = { ...active, state: 'stopping', streamState: 'closing', sampledAt: startedAt + 2 };
const emptyHistory = { mode: 'operativo', database: 'available', sessions: [] };
const history = { mode: 'operativo', database: 'available', sessions: [{
  sessionId, mode: 'operativo', startedAt, endedAt: startedAt + 60_000, durationMs: 60_000,
  validationStatus: 'aceptada', telemetryInserted: 12, interruptions: 1, resumed: 1,
  closure: 'confirmed', stoppedReason: 'stopped', streamCloseFailed: false,
}] };

const entry = `
import '/src/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AppShell } from '/src/shared/layout/AppShell.tsx';
import { AdminService } from '/src/features/admin/services/admin_service.ts';
import { CronoScreen } from '/src/features/crono/screen/CronoScreen.tsx';
import { firebaseAuth } from '/src/shared/config/firebase.ts';
await firebaseAuth.authStateReady();
AdminService.getAdministrador = async () => null;
const user = { uid: 'test-admin', getIdToken: async () => 'session-token' };
Object.defineProperty(firebaseAuth, 'currentUser', { get: () => user });
const base = Date.now();
let offset = 0;
Date.now = () => base + offset;
const timers = new Map();
let nextId = 0;
const realSetTimeout = window.setTimeout.bind(window);
const realClearTimeout = window.clearTimeout.bind(window);
window.setTimeout = (callback, ms, ...args) => {
  if (ms !== 5000 && ms !== 15000) return realSetTimeout(callback, ms, ...args);
  const id = --nextId;
  timers.set(id, { callback, ms, args, next: offset + ms });
  return id;
};
window.clearTimeout = id => { if (!timers.delete(id)) realClearTimeout(id); };
const requests = [];
const realFetch = window.fetch.bind(window);
window.fetch = (url, init) => {
  const path = String(url);
  if (!path.startsWith('/api/crono/v1')) return realFetch(url, init);
  return new Promise((resolve, reject) => {
    const request = { url: path, method: init?.method, headers: init?.headers, body: init?.body,
      signal: init?.signal, resolve, resolved: false, aborted: false };
    requests.push(request);
    init?.signal?.addEventListener('abort', () => {
      request.aborted = true;
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
};
const root = createRoot(document.getElementById('root'));
window.crono = {
  requests,
  mount: () => root.render(createElement(MemoryRouter, { initialEntries: ['/crono'] },
    createElement(AppShell, null, createElement(CronoScreen)))),
  leave: () => root.render(null),
  timerCount: () => timers.size,
  advance: ms => {
    const end = offset + ms;
    while (true) {
      let next = Infinity;
      let id = 0;
      for (const [key, timer] of timers) if (timer.next < next) { next = timer.next; id = key; }
      if (next > end) break;
      offset = next;
      const timer = timers.get(id);
      timers.delete(id);
      timer.callback(...timer.args);
    }
    offset = end;
  },
  respond: (index, body, status = 200) => {
    const request = requests[index];
    if (!request || request.resolved) throw new Error('Solicitud inválida o ya respondida: ' + index);
    request.resolved = true;
    request.resolve(Response.json(body, { status }));
  },
};
window.crono.mount();
`;

let vite: Awaited<ReturnType<typeof createServer>>;
let browser: Awaited<ReturnType<typeof startBrowser>>;
const exceptions: string[] = [];
const includes = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;

async function respond(path: string, body: unknown, status = 200) {
  await browser.waitFor(`window.crono.requests.some(r => !r.resolved && r.url.includes(${JSON.stringify(path)}))`);
  const index = await browser.evaluate(`window.crono.requests.findIndex(r => !r.resolved && r.url.includes(${JSON.stringify(path)}))`);
  await browser.evaluate(`window.crono.respond(${index}, ${JSON.stringify(body)}, ${status})`);
}
async function click(text: string, selector?: string) {
  const payload = JSON.stringify({ text, selector: selector ?? null });
  const found = await browser.evaluate(`(() => {
    const { text, selector } = ${payload};
    const root = selector === null ? document : document.querySelector(selector);
    if (!root) return false;
    const b = [...root.querySelectorAll('button')]
      .find(button => button.textContent.trim() === text && !button.disabled);
    if (!b) return false; b.click(); return true; })()`);
  assert.equal(found, true, `No se encontró el botón ${text}`);
}
async function count() { return browser.evaluate('window.crono.requests.length'); }

async function remount() {
  await browser.evaluate('window.crono.leave()');
  await browser.waitFor('!document.querySelector(".app-shell")');
  await browser.evaluate('window.crono.requests.length = 0; window.crono.mount()');
}

before(async () => {
  vite = await createServer({ mode: 'crono-local', envDir: false, logLevel: 'error',
    define: {
      'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('test-key'),
      'import.meta.env.VITE_FIREBASE_AUTH_DOMAIN': JSON.stringify('test.firebaseapp.com'),
      'import.meta.env.VITE_FIREBASE_DATABASE_URL': JSON.stringify('https://test-default-rtdb.firebaseio.com'),
      'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify('test-project'),
      'import.meta.env.VITE_FIREBASE_APP_ID': JSON.stringify('test-app'),
    },
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    plugins: [{ name: 'crono-polling-test',
      resolveId(id) { if (id === '/crono-polling-entry.ts') return '\0crono-polling-entry'; },
      load(id) { if (id === '\0crono-polling-entry') return entry; },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== '/crono-polling-test') return next();
          void server.transformIndexHtml('/crono-polling-test',
            '<div id="root"></div><script type="module" src="/crono-polling-entry.ts"></script>')
            .then(html => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
        });
      },
    }] });
  await vite.listen();
  const address = vite.httpServer!.address();
  assert.ok(address && typeof address !== 'string');
  browser = await startBrowser();
  browser.on('Runtime.exceptionThrown', event => exceptions.push(
    event.exceptionDetails.exception?.description ?? event.exceptionDetails.text));
  browser.on('Fetch.requestPaused', event => {
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(event.request.url).hostname);
    void browser.send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
      requestId: event.requestId, ...(!local ? { errorReason: 'BlockedByClient' } : {}),
    });
  });
  await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await browser.send('Page.navigate', { url: `http://127.0.0.1:${address.port}/crono-polling-test` });
  await browser.waitFor('window.crono?.requests.length >= 2');
});

after(async () => { await browser?.close(); await vite?.close(); });

describe('CRONO: pantalla, refresco y acciones', () => {
  it('consulta estado e historial al entrar y respeta 15 s en espera y 5 s activo', async () => {
    await respond('/status', idle);
    await respond('/sessions', emptyHistory);
    await browser.waitFor(includes('En espera'));
    const initial = await count();
    await browser.evaluate('window.crono.advance(14999)');
    assert.equal(await count(), initial);
    await browser.evaluate('window.crono.advance(1)');
    await browser.waitFor(`window.crono.requests.length === ${initial + 1}`);
    await respond('/status', active);
    await respond('/sessions', history);
    await browser.waitFor(includes('Recolectando'));
    await browser.waitFor(includes(sessionId));
    const activeCount = await count();
    await browser.evaluate('window.crono.advance(4999)');
    assert.equal(await count(), activeCount);
    await browser.evaluate('window.crono.advance(1)');
    await browser.waitFor(`window.crono.requests.length === ${activeCount + 1}`);
    await respond('/status', active);
    await browser.waitFor(includes('Recolectando'));
    const requests = await browser.evaluate(`window.crono.requests.map(({url, method, headers}) => ({url, method, headers}))`);
    assert.ok(requests.every((request: { headers: Record<string, string> }) =>
      request.headers.Authorization === 'Bearer session-token'));
  });

  it('no solapa consultas y usa el mismo Bearer', async () => {
    const before = await count();
    await browser.evaluate('window.crono.advance(5000)');
    await browser.waitFor(`window.crono.requests.length === ${before + 1}`);
    await browser.evaluate('window.crono.advance(60000)');
    assert.equal(await count(), before + 1);
    await respond('/status', idle);
    await respond('/sessions', emptyHistory);
    await browser.waitFor(includes('En espera'));
    await browser.waitFor('!![...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Iniciar operativo" && !b.disabled)');
  });

  it('contiene el desplazamiento horizontal del historial dentro del AppShell', async t => {
    await remount();
    await respond('/status', idle);
    await respond('/sessions', history);
    await browser.waitFor('!!document.querySelector(".app-shell .app-content .crono-table tbody tr")');
    await browser.waitFor(includes('En espera'));
    const captures = process.env.CRONO_CAPTURE === '1'
      ? await mkdtemp(join(tmpdir(), 'opencode', 'crono-r01-')) : null;
    if (captures) t.diagnostic(`Capturas: ${captures}`);
    for (const width of [360, 412, 768, 1024, 1200, 1280]) {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      const measured = await browser.evaluate(`(() => {
        const region = document.querySelector('.crono-table-scroll');
        region.scrollLeft = region.scrollWidth;
        const result = { viewport: innerWidth, page: document.documentElement.scrollWidth,
          body: document.body.scrollWidth, tableViewport: region.clientWidth,
          tableContent: region.scrollWidth, tableScroll: region.scrollLeft };
        region.scrollLeft = 0;
        return result;
      })()`);
      t.diagnostic(JSON.stringify(measured));
      assert.equal(measured.viewport, width);
      assert.ok(measured.page <= width && measured.body <= width, `Desborde de página a ${width}px`);
      if (width <= 1024) assert.ok(measured.tableContent > measured.tableViewport, `El historial debe necesitar scroll a ${width}px`);
      if (measured.tableContent > measured.tableViewport) assert.ok(measured.tableScroll > 0);
      if (captures) {
        const image = await browser.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
        await writeFile(join(captures, `crono-${width}.png`), Buffer.from(image.data, 'base64'));
      }
    }
  });

  it('inicia y detiene con los cuerpos exactos y refresca estado e historial', async () => {
    await click('Iniciar operativo');
    await browser.waitFor('!!document.querySelector(".modal")');
    await click('Iniciar', '.modal');
    await browser.waitFor(`window.crono.requests.some(r => !r.resolved && r.url.endsWith('/runs'))`);
    const startIndex = await browser.evaluate(`window.crono.requests.findIndex(r => !r.resolved && r.url.endsWith('/runs'))`);
    const start = await browser.evaluate(`(() => { const r = window.crono.requests[${startIndex}];
      return { method: r.method, body: r.body, contentType: r.headers['Content-Type'] }; })()`);
    assert.deepEqual(start, { method: 'POST',
      body: JSON.stringify({ mode: 'operativo', expectedControlVersion: controlVersion }),
      contentType: 'application/json' });
    await browser.evaluate(`window.crono.respond(${startIndex}, ${JSON.stringify(active)})`);
    await browser.waitFor(includes('Ejecución iniciada en modo operativo.'));
    await respond('/status', active);
    await respond('/sessions', history);
    await browser.waitFor(includes('Detener ejecución'));

    await click('Detener ejecución');
    await browser.waitFor('!!document.querySelector(".modal")');
    await click('Detener', '.modal');
    await browser.waitFor(`window.crono.requests.some(r => !r.resolved && r.url.endsWith('/stop'))`);
    const stopIndex = await browser.evaluate(`window.crono.requests.findIndex(r => !r.resolved && r.url.endsWith('/stop'))`);
    const stop = await browser.evaluate(`(() => { const r = window.crono.requests[${stopIndex}];
      return { method: r.method, body: r.body, contentType: r.headers['Content-Type'] }; })()`);
    assert.deepEqual(stop, { method: 'POST', body: '{}', contentType: 'application/json' });
    await browser.evaluate(`window.crono.respond(${stopIndex}, ${JSON.stringify({ runId, result: 'requested' })})`);
    await browser.waitFor(includes('Detención solicitada.'));
    await respond('/status', stopping);
    await respond('/sessions', history);
    await browser.waitFor(includes('Deteniendo'));
  });

  it('una denegación retira el estado y deshabilita los controles', async () => {
    await browser.waitFor('!![...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Actualizar" && !b.disabled)');
    await click('Actualizar');
    await respond('/status', {}, 403);
    await browser.waitFor(includes('Acceso denegado'));
    assert.equal(await browser.evaluate('!!document.querySelector(".crono-status")'), false);
    assert.equal(await browser.evaluate('[...document.querySelectorAll(".crono-control button")].some(b => !b.disabled)'), false);
    await respond('/sessions', emptyHistory);
    assert.deepEqual(exceptions, []);
  });

  it('salir limpia los temporizadores y aborta la consulta pendiente', async () => {
    await click('Actualizar');
    await browser.waitFor('window.crono.requests.some(r => !r.resolved && r.url.includes("/status"))');
    const index = await browser.evaluate('window.crono.requests.findIndex(r => !r.resolved && r.url.includes("/status"))');
    await browser.evaluate('window.crono.leave()');
    await browser.waitFor('window.crono.timerCount() === 0');
    assert.equal(await browser.evaluate(`window.crono.requests[${index}].aborted`), true);
    assert.equal(await browser.evaluate('document.getElementById("root").textContent'), '');
    assert.deepEqual(exceptions, []);
  });

  it('descarta un polling anterior al inicio aunque se resuelva después', async () => {
    await remount();
    await respond('/status', idle);
    await respond('/sessions', emptyHistory);
    await browser.waitFor(includes('En espera'));

    const staleIndex = await count();
    await browser.evaluate('window.crono.advance(15000)');
    await browser.waitFor(`window.crono.requests[${staleIndex}]?.url.endsWith('/status')`);
    await click('Iniciar operativo');
    await browser.waitFor('!!document.querySelector(".modal")');
    await click('Iniciar', '.modal');
    await respond('/runs', active);
    await browser.waitFor(includes('Recolectando'));

    await browser.evaluate(`window.crono.respond(${staleIndex}, ${JSON.stringify(idle)})`);
    // El refresco en cola confirma que la respuesta vieja terminó de procesarse.
    await browser.waitFor(`window.crono.requests.some((r, i) => i > ${staleIndex} && r.url.endsWith('/status'))`);
    await browser.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))');
    assert.equal(await browser.evaluate(includes('En espera')), false);
    assert.equal(await browser.evaluate(includes('Recolectando')), true);
    await browser.evaluate('window.crono.leave()');
    await browser.waitFor('!document.querySelector(".app-shell")');
    assert.deepEqual(exceptions, []);
  });
});
