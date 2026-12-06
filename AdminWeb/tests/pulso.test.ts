import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getPulso, parsePulsoData, PulsoQueryError } from '../src/features/pulso/services/pulso_service.ts';
import { barRatio, checkAge, dayParts, formatClock, formatDayLabel, formatDuration, formatLimaMoment, formatMoment,
  groupTripsByDate, historyPeriodLabels, observedTripDetails, periodRange, servicePresentation, stateLabels, tripLabels } from '../src/features/pulso/pulsoPresentation.ts';
import { readPulsoApiUrl } from '../src/shared/config/env.ts';
import { tripDurationClass, tripHistory } from '../src/features/pulso/pulsoPresentation.ts';

const empty = { service: null, buses: [], activeIncidents: [], recentIncidents: [] };
const bus = {
  busId: 'TEST', activeIncidents: [], recentIncidents: [],
  observedState: { classification: 'active-publishing', monitoringActive: true, declaredActive: true, publicationTimestamp: 1000 },
  lastCheck: { evaluatedAt: 1000, ageMs: 50, staleAfterMs: 180000, freshness: 'recent', sourceStatus: 'ok' },
};
const observed = { ...empty, buses: [bus], service: { status: 'ok', evaluatedAt: 1000, ageMs: 50,
  staleAfterMs: 180000, activeBuses: ['TEST'], invalidBuses: [] } };
const withStart = (start: unknown) => ({ ...observed, buses: [{ ...bus,
  observedState: { ...bus.observedState, observedTripStartedAt: start } }] });
const fetchOf = (status: number, body: unknown) => (async () => Response.json(body, { status })) as typeof fetch;
const signal = () => new AbortController().signal;

it('distingue historial vacío e inaccesible y valida duración e identidad', () => {
  assert.deepEqual(parsePulsoData({ ...empty, trips: [] }).trips, []);
  for (const trips of [null, [{ id: 'malformed' }]]) assert.equal(parsePulsoData({ ...empty, trips }).trips, null);
  assert.equal(parsePulsoData(empty).trips, undefined);
});

it('clasifica en los límites y suma el recorrido completo al día de inicio en Lima', () => {
  assert.deepEqual([299_999, 300_000, 3_599_999, 3_600_000, 21_599_999, 21_600_000].map(tripDurationClass),
    ['Muy corto', 'Corta duración', 'Corta duración', 'Parcial', 'Parcial', 'Prolongado']);
  const startedAt = Date.parse('2026-12-02T04:59:00Z');
  const trip = { id: 'trip', busId: 'TEST', startedAt, endedAt: startedAt + 300_000, durationMs: 300_000, incidentCount: 0 };
  assert.deepEqual(tripHistory([trip], '2026-12-01', '2026-12-01', 'Corta duración').days,
    [{ date: '2026-12-01', count: 1, durationMs: 300_000 }]);
  assert.deepEqual(tripHistory([trip], '2026-12-02', '', '').records, []);
});
describe('cliente PULSO: contrato, sesión y consulta exclusiva de lectura', () => {
  it('consulta el origen HTTPS configurado con el mismo Bearer, sin cookies ni redirects', async () => {
    await getPulso(async () => 'session-token', signal(), (async (url, options) => {
      assert.equal(url, 'https://pulso.test.invalid/api/pulso');
      assert.deepEqual(options?.headers, { Authorization: 'Bearer session-token' });
      assert.equal(options?.method, 'GET');
      assert.equal(options?.credentials, 'omit');
      assert.equal(options?.cache, 'no-store');
      assert.equal(options?.redirect, 'error');
      return Response.json(empty);
    }) as typeof fetch, 'https://pulso.test.invalid/');
  });
  it('mantiene el proxy local y exige origen real en producción sin bloquear otras funciones del panel', () => {
    assert.equal(readPulsoApiUrl(undefined, false), '/api/pulso');
    assert.throws(() => readPulsoApiUrl(undefined, true), /VITE_PULSO_API_ORIGIN/);
    assert.throws(() => readPulsoApiUrl('', true), /VITE_PULSO_API_ORIGIN/);
  });
  it('rechaza orígenes inseguros antes de obtener tokens o hacer HTTP', async () => {
    let calls = 0;
    for (const origin of ['http://pulso.test.invalid', 'https://localhost', 'https://127.0.0.1',
      'https://user:secret@pulso.test.invalid', 'https://pulso.test.invalid/path', 'https://pulso.test.invalid/?token=x',
      'https://pulso.test.invalid/#token', 'invalid']) {
      await assert.rejects(getPulso(async () => { calls++; return 'token'; }, signal(),
        (async () => { calls++; return Response.json(empty); }) as typeof fetch, origin), PulsoQueryError);
    }
    assert.equal(calls, 0);
  });
  it('reutiliza el token, solo hace GET /api/pulso y no permite caché ni redirecciones', async () => {
    let calls = 0;
    const result = await getPulso(async () => 'session-token', signal(), (async (url, options) => {
      calls++;
      assert.equal(url, '/api/pulso');
      assert.equal(options?.method, 'GET');
      assert.deepEqual(options?.headers, { Authorization: 'Bearer session-token' });
      assert.equal(options?.cache, 'no-store');
      assert.equal(options?.redirect, 'error');
      assert.equal(options?.body, undefined);
      return Response.json(empty);
    }) as typeof fetch);
    assert.equal(calls, 1);
    assert.deepEqual(result, empty);
  });
  it('sin sesión no llama al Worker', async () => {
    await assert.rejects(getPulso(async () => null, signal(), (() => { throw new Error('No debe llamar'); }) as typeof fetch),
      (e: unknown) => e instanceof PulsoQueryError && e.denied);
  });
  for (const status of [401, 403]) it(`distingue acceso denegado HTTP ${status}`, async () => {
    await assert.rejects(getPulso(async () => 'token', signal(), fetchOf(status, { error: 'private' })),
      (e: unknown) => e instanceof PulsoQueryError && e.denied && !e.message.includes('private'));
  });
  for (const status of [404, 500, 503]) it(`HTTP ${status} no se transforma en datos vacíos`, async () => {
    await assert.rejects(getPulso(async () => 'token', signal(), fetchOf(status, empty)),
      (e: unknown) => e instanceof PulsoQueryError && !e.denied);
  });
  it('rechaza HTML, respuestas incompletas e inconsistencias de D1 vacía', async () => {
    await assert.rejects(getPulso(async () => 'token', signal(), (async () => new Response('<html>SPA</html>')) as typeof fetch));
    for (const value of [null, {}, { ...observed, buses: [] }, { ...observed, buses: [bus, bus] },
      { ...observed, buses: [{ ...bus, observedState: { ...bus.observedState, classification: 'new-state' } }] }]) {
      assert.throws(() => parsePulsoData(value), PulsoQueryError);
    }
  });
  it('errores de red o del proveedor de token no son denegación ni exponen mensajes internos', async () => {
    for (const token of [async () => { throw new Error('sensitive'); }, async () => 'token']) {
      await assert.rejects(getPulso(token, signal(), (async () => { throw new Error('sensitive'); }) as typeof fetch),
        (e: unknown) => e instanceof PulsoQueryError && !e.denied && !e.message.includes('sensitive'));
    }
  });
  it('cancelar mientras se obtiene el token termina la consulta sin llamar a la API', async () => {
    const controller = new AbortController();
    let resolve: (token: string) => void = () => {};
    let calls = 0;
    const result = getPulso(() => new Promise(r => { resolve = r; }), controller.signal,
      (async () => { calls++; return Response.json(empty); }) as typeof fetch);
    controller.abort();
    await assert.rejects(result);
    resolve('token');
    await new Promise(r => setTimeout(r, 0));
    assert.equal(calls, 0);
  });
  it('acepta incidentes abiertos y cerrados y conserva exactamente los últimos 20', () => {
    const open = { id: 'open', kind: 'tracking-interrupted', openedAt: 1000, updatedAt: 2000,
      closedAt: null, closeReason: null, durationMs: null };
    const closed = { ...open, id: 'closed', closedAt: 3000, closeReason: 'tracking-inactive', durationMs: 2000 };
    const history = Array.from({ length: 20 }, (_, i) => ({ ...closed, busId: 'TEST', id: String(i) }));
    assert.deepEqual(parsePulsoData({ ...observed, activeIncidents: [{ ...open, busId: 'TEST' }], recentIncidents: history }).recentIncidents, history);
    assert.throws(() => parsePulsoData({ ...observed, activeIncidents: [{ ...closed, busId: 'TEST' }] }));
    assert.throws(() => parsePulsoData({ ...observed, activeIncidents: [{ ...open, busId: 'OTHER' }] }));
    assert.throws(() => parsePulsoData({ ...observed, recentIncidents: [...history, { ...closed, busId: 'TEST' }] }));
  });
});
describe('presentación sin reevaluar el seguimiento', () => {
  it('separa el estado del recorrido de la revisión del monitor y sus fallos', () => {
    const service = parsePulsoData(observed).service!;
    assert.equal(tripLabels['inactive-unconfirmed'].label, 'Bus fuera de recorrido');
    assert.equal(tripLabels['active-publishing'].label, 'Seguimiento activo');
    assert.equal(tripLabels['active-publication-stale'].label, 'Seguimiento interrumpido');
    assert.equal(tripLabels['recovering-confirmed'].label, 'Recuperación confirmada');
    assert.equal(tripLabels['source-unavailable'].label, 'Estado del recorrido sin confirmar');
    assert.equal(servicePresentation(service, false, false).label, 'Revisión reciente');
    assert.equal(servicePresentation(service, false, false).connection, 'Consulta correcta');
    assert.equal(servicePresentation(service, true, false).label, 'Sin revisión reciente');
    assert.equal(servicePresentation(service, false, true).label, 'Última revisión guardada');
    const failed = servicePresentation({ ...service, status: 'unavailable' }, false, false);
    assert.equal(failed.label, 'Revisión con fallo de conexión');
    assert.equal(failed.connection, 'No se pudo consultar');
    assert.equal(failed.tone, 'warning');
    assert.equal(servicePresentation({ ...service, status: 'invalid' }, false, false).label, 'Revisión con datos inválidos');
  });
  it('acepta inicio ausente, null o válido, y rechaza fechas incoherentes', () => {
    for (const start of [undefined, null, 1000]) {
      assert.doesNotThrow(() => parsePulsoData(withStart(start)));
    }
    for (const start of [0, -1, 1001, '1000', 1.5]) {
      assert.throws(() => parsePulsoData(withStart(start)), PulsoQueryError);
    }
  });
  it('duración en minutos y horas desde el inicio guardado, no desde la apertura de Central', () => {
    const [data] = parsePulsoData(withStart(1000)).buses;
    assert.equal(observedTripDetails(data, 5000, 5000, false)?.elapsed, '0 min');
    assert.equal(observedTripDetails(data, 5000, 65000, false)?.elapsed, '1 min');
    const hours = { ...data, lastCheck: { ...data.lastCheck!, evaluatedAt: 7_201_000, ageMs: 0 } };
    assert.equal(observedTripDetails(hours, 5000, 5000, false)?.elapsed, '2 h 0 min');
    assert.equal(observedTripDetails(hours, 9000, 9000, false)?.elapsed, '2 h 0 min');
    assert.equal(observedTripDetails(hours, 9000, 9000, false)?.start, formatMoment(1000));
  });
  it('no inventa inicio anterior, ni duración inactiva, y limita datos antiguos o errores a la comprobación guardada', () => {
    const [data] = parsePulsoData(observed).buses;
    assert.deepEqual(observedTripDetails(data, 5000, 5000, false), { start: 'Sin información disponible', elapsed: 'No calculable' });
    const inactive = { ...data, observedState: { ...data.observedState!, monitoringActive: false, declaredActive: false } };
    assert.deepEqual(observedTripDetails(inactive, 5000, 5000, false), { start: 'No aplica', elapsed: 'No aplica' });
    const active = { ...data, observedState: { ...data.observedState!, observedTripStartedAt: 1000 },
      lastCheck: { ...data.lastCheck!, evaluatedAt: 2_701_000, ageMs: 0 } };
    const frozen = '45 min (hasta la última comprobación guardada)';
    assert.equal(observedTripDetails(active, 5000, 65000, true)?.elapsed, frozen);
    assert.equal(observedTripDetails(active, 5000, 245000, false)?.elapsed, frozen);
    assert.equal(observedTripDetails({ ...active, lastCheck: { ...active.lastCheck, sourceStatus: 'unavailable' } }, 5000, 65000, false)?.elapsed, frozen);
  });
  it('distingue ausencia de registros de comprobaciones sin incidentes', () => {
    assert.equal(parsePulsoData(empty).service, null);
    assert.equal(parsePulsoData({ ...empty, service: { ...observed.service, activeBuses: [] } }).service?.status, 'ok');
  });
  it('envejece la comprobación aunque la pantalla permanezca abierta sin peticiones', () => {
    const [data] = parsePulsoData(observed).buses;
    const check = data.lastCheck!;
    assert.deepEqual(checkAge(check, 5000, 5000 + 179950), { ageMs: 180000, old: false });
    assert.deepEqual(checkAge(check, 5000, 5000 + 179951), { ageMs: 180001, old: true });
    assert.equal(data.observedState?.classification, 'active-publishing');
    assert.equal(stateLabels['inactive-unconfirmed'].label, 'Recorrido inactivo · Finalización no confirmada');
  });
  it('no rejuvenece un dato marcado antiguo por el servidor ni por reloj local regresivo', () => {
    assert.equal(checkAge({ ...parsePulsoData(observed).buses[0].lastCheck!, freshness: 'old' }, 5000, 4000).old, true);
  });
  it('formatea duración sin confundir milisegundos, segundos y minutos', () => {
    assert.equal(formatDuration(0), '0 s');
    assert.equal(formatDuration(180001), '3 min 0 s');
    assert.equal(formatDuration(3661000), '1 h 1 min');
    assert.equal(formatDuration(25 * 3_600_000), '25 h 0 min');
    assert.equal(formatMoment(Date.parse('2026-12-05T17:47:07Z')), '05/12/2026, 12:47:07');
  });
  it('calcula periodos de Lima y barras proporcionales al máximo sin tope de 24 horas', () => {
    const now = Date.parse('2026-12-05T15:00:00Z');
    assert.deepEqual(periodRange('today', now), { from: '2026-12-05', to: '2026-12-05', invalid: false });
    assert.deepEqual(periodRange('last7', now), { from: '2026-11-29', to: '2026-12-05', invalid: false });
    assert.deepEqual(periodRange('last30', now), { from: '2026-11-06', to: '2026-12-05', invalid: false });
    assert.deepEqual(periodRange('month', now), { from: '2026-12-01', to: '2026-12-05', invalid: false });
    assert.deepEqual(periodRange('all', now), { from: '', to: '', invalid: false });
    assert.deepEqual(periodRange('custom', now, '2026-12-04', '2026-12-02'),
      { from: '2026-12-04', to: '2026-12-02', invalid: true });
    assert.deepEqual(periodRange('custom', now, '2026-12-01', '2026-12-05'),
      { from: '2026-12-01', to: '2026-12-05', invalid: false });
    assert.equal(historyPeriodLabels.last7, 'Últimos 7 días');
    assert.equal(formatDayLabel('2026-12-05'), 'Sábado, 5 de diciembre');
    assert.deepEqual(dayParts('2026-12-05'), { short: '5 dic.', weekday: 'sáb', full: 'Sábado, 5 de diciembre' });
    assert.equal(barRatio(90, 120), 0.75);
    assert.equal(barRatio(120, 120), 1);
    assert.equal(barRatio(180, 120), 1);
    assert.equal(barRatio(0, 0), 0);
    assert.equal(formatDuration(30 * 3_600_000), '30 h 0 min');
  });
  it('agrupa por fecha de inicio en Lima, conserva la clasificación e indica el cruce de medianoche', () => {
    const start = Date.parse('2026-12-05T23:50:00-05:00');
    const end = Date.parse('2026-12-06T00:20:00-05:00');
    const night = { id: 'night', busId: 'TEST', startedAt: start, endedAt: end, durationMs: end - start, incidentCount: 0 };
    const dayStart = Date.parse('2026-12-04T10:00:00-05:00');
    const day = { id: 'day', busId: 'OTHER', startedAt: dayStart, endedAt: dayStart + 3_600_000,
      durationMs: 3_600_000, incidentCount: 1 };
    const history = tripHistory([night, day], '', '', '');
    const groups = groupTripsByDate(history.records);
    assert.deepEqual(groups.map(group => group.date), ['2026-12-05', '2026-12-04']);
    assert.deepEqual(groups[0].trips.map(trip => trip.id), ['night']);
    assert.equal(history.records.find(trip => trip.id === 'day')?.label, 'Parcial');
    assert.equal(formatClock(start, false), '23:50');
    assert.equal(formatLimaMoment(start, start, false), '23:50');
    assert.equal(formatLimaMoment(end, start, false), '6 dic. · 00:20');
    assert.equal(formatLimaMoment(null, start), 'Sin información');
  });
});
