import React from 'react';
import {AppRegistry, PermissionsAndroid, Platform} from 'react-native';
import TestRenderer, {act} from 'react-test-renderer';
import Geolocation from '@react-native-community/geolocation';
import {SendCoordinates} from '../src/screen/SendCoordinates';

const BUS = 'AHK-459';
const PLATE = `/pilotoStop/${BUS}`;
const SIGNAL = `${PLATE}/request/commandId`;
const LOCATION = `/ubicacion_buses/${BUS}`;
const RUN_A = 'a'.repeat(20);
const RUN_B = 'b'.repeat(20);
const COMMAND = 'c'.repeat(20);
const ORIGIN = 'https://test.firebaseio.com';
const UID = 'pilot';
const position = {coords: {latitude: -12.05, longitude: -77.08, heading: 0, speed: 0}};

const mockNative = {start: jest.fn(), stop: jest.fn()};
const mockRef = jest.fn();
const mockUpdate = jest.fn();
const mockGetToken = jest.fn();
let mockUid: string;
jest.mock('../src/screen/MonthlyDrivers', () => ({MonthlyDrivers: () => null}));
jest.mock('react-native-background-actions/src/RNBackgroundActionsModule', () => ({
  RNBackgroundActions: {start: (options: unknown) => mockNative.start(options), stop: () => mockNative.stop()},
  nativeEventEmitter: {addListener: jest.fn()},
}));
jest.mock('@react-native-firebase/database', () => ({
  __esModule: true, default: () => ({ref: mockRef, app: {options: {databaseURL: ORIGIN}}}),
}));
jest.mock('@react-native-firebase/auth', () => ({
  __esModule: true, default: () => ({currentUser: {uid: mockUid, getIdToken: mockGetToken}}),
}));
jest.mock('@react-native-firebase/crashlytics', () => ({
  __esModule: true, default: () => ({recordError: jest.fn()}),
}));
jest.mock('@react-native-community/geolocation', () => ({
  __esModule: true, default: {watchPosition: jest.fn(), clearWatch: jest.fn()},
}));

type Target = {runId: string; pilotUid: string; available: boolean};
type Signal = (snapshot: {val: () => unknown}) => void;
type PositionCallback = (fix: typeof position) => Promise<void>;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return {promise, resolve};
};
const response = (value: unknown, status = 200, etag: string | null = null) => ({
  status, headers: {get: (key: string) => key === 'etag' ? etag : null}, json: async () => value,
} as Response);
const order = (runId = RUN_A, extra: Record<string, unknown> = {}) => ({
  runId, pilotUid: UID, commandId: COMMAND, action: 'STOP', issuedBy: 'admin',
  issuedAt: Date.now(), expiresAt: Date.now() + 90_000, ...extra,
});

describe('T02: canal de detención con parada y escritor de ubicación reales', () => {
  let screen: ReturnType<typeof TestRenderer.create> | undefined;
  let fetcher: jest.SpyInstance<ReturnType<typeof fetch>, Parameters<typeof fetch>>;
  let target: Target | null;
  let etag: string;
  let watch: PositionCallback;
  let listener: Signal;
  let task: Parameters<typeof AppRegistry.registerHeadlessTask>[1];
  let readRequest: () => Promise<Response>;
  const push = jest.fn();
  const on = jest.fn();
  const off = jest.fn();
  const calls = (path: string, method: string) => fetcher.mock.calls.filter(([url, init]) =>
    String(url).startsWith(`${ORIGIN}${PLATE}/${path}.json?`) && (init?.method ?? 'GET') === method);
  const acks = () => calls('ack', 'PUT').map(([, init]) => JSON.parse(String(init?.body)));
  const has = (label: string) => screen!.root.findAllByProps({accessibilityLabel: label}).length > 0;
  const button = (label: string) => screen!.root.findAllByProps({accessibilityLabel: label})
    .find(node => typeof node.props.onPress === 'function')!.props.onPress as () => Promise<unknown>;
  const start = async () => { await act(async () => { await button('INICIAR RECORRIDO')(); }); };
  const manualStop = async () => { await act(async () => { await button('DETENER RECORRIDO')(); }); };
  const deliver = async (id: unknown = COMMAND) => { await act(async () => { listener({val: () => id}); }); };
  const fix = async () => { await act(async () => { await watch(position); }); };
  const mount = async () => { await act(async () => {
    screen = TestRenderer.create(<SendCoordinates technical={{uid: UID, busId: BUS,
      resolveStart: async () => ({busId: BUS, offline: false}), onLock: jest.fn()}} />);
  }); };

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-02T18:00:00Z'));
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    jest.spyOn(AppRegistry, 'registerHeadlessTask').mockImplementation((_name, factory) => { task = factory; });
    jest.mocked(Geolocation.watchPosition).mockReset().mockImplementation(callback => {
      watch = callback as unknown as PositionCallback;
      return 7;
    });
    jest.mocked(Geolocation.clearWatch).mockReset();
    mockNative.start.mockReset().mockImplementation(async ({parameters}) => { task()(parameters); });
    mockNative.stop.mockReset().mockResolvedValue(undefined);
    mockUpdate.mockReset().mockResolvedValue(undefined);
    mockGetToken.mockReset().mockResolvedValue('token-test');
    mockUid = UID;
    push.mockReset().mockReturnValueOnce({key: RUN_A}).mockReturnValue({key: RUN_B});
    on.mockReset().mockImplementation((_event, callback: Signal) => { listener = callback; });
    off.mockReset();
    mockRef.mockReset().mockImplementation((path: string) => {
      if (path === SIGNAL) { return {on, off}; }
      if (path === `${PLATE}/target`) { return {push}; }
      if (path === LOCATION) { return {update: (value: unknown) => mockUpdate(path, value)}; }
      throw new Error(`Unexpected SDK path ${path}`);
    });
    target = null;
    etag = '"empty"';
    readRequest = async () => response(order());
    fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url).split('?')[0];
      if (path === `${ORIGIN}${PLATE}/target.json`) {
        const headers = init?.headers as Record<string, string>;
        if (init?.method === 'PUT') {
          if (headers['If-Match'] !== etag) { return response(target, 412, etag); }
          target = JSON.parse(String(init.body));
          etag += '+';
          return response(target);
        }
        expect(headers['X-Firebase-ETag']).toBe('true');
        return response(target, 200, etag);
      }
      if (path === `${ORIGIN}${PLATE}/request.json`) { return readRequest(); }
      if (path === `${ORIGIN}${PLATE}/ack.json` && init?.method === 'PUT') { return response(null); }
      throw new Error(`Unexpected REST path ${path}`);
    });
    await mount();
  });

  afterEach(async () => {
    if (!screen) { await mount(); }
    mockNative.stop.mockResolvedValue(undefined);
    if (has('DETENER RECORRIDO')) { await manualStop(); }
    await act(async () => { screen?.unmount(); });
    screen = undefined;
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('no espera el alta y conserva GPS, heartbeat y parada manual ante una falla total del canal', async () => {
    const connection = deferred<Response>();
    fetcher.mockImplementation(() => connection.promise);
    await start();
    expect(has('DETENER RECORRIDO')).toBe(true);
    expect(calls('target', 'GET')).toHaveLength(1);
    expect(on).not.toHaveBeenCalled();
    await fix();
    await act(async () => { jest.advanceTimersByTime(8000); });
    expect(mockUpdate.mock.calls.map(([, value]) => value.isActive)).toEqual([true, true]);
    await manualStop();
    expect(has('INICIAR RECORRIDO')).toBe(true);
    expect(mockUpdate).toHaveBeenLastCalledWith(LOCATION, {isActive: false});
    await act(async () => { connection.resolve(response(null, 503)); });
    expect(calls('target', 'PUT')).toHaveLength(0);
    expect(acks()).toEqual([]);
  });

  it('detiene una vez sin pantalla; espera la publicación original y retira el receptor', async () => {
    await start();
    const publication = deferred<void>();
    mockUpdate.mockReturnValueOnce(publication.promise);
    await act(async () => { screen?.unmount(); });
    screen = undefined;
    await deliver();
    await deliver();
    expect(mockNative.stop).toHaveBeenCalledTimes(1);
    expect(Geolocation.clearWatch).toHaveBeenCalledWith(7);
    expect(mockUpdate.mock.calls).toEqual([[LOCATION, {isActive: false}]]);
    expect(acks()).toEqual([]);
    expect(off).toHaveBeenCalledTimes(1);
    expect(off).toHaveBeenCalledWith('value', listener);
    expect(target).toEqual({runId: RUN_A, pilotUid: UID, available: false});
    await mount();
    expect(has('INICIAR RECORRIDO')).toBe(true);
    await act(async () => { publication.resolve(); });
    expect(acks()).toEqual([{commandId: COMMAND, runId: RUN_A, status: 'confirmed', recordedAt: {'.sv': 'timestamp'}}]);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(calls('request', 'GET')).toHaveLength(1);
  });

  it.each([
    ['orden de A', () => response(order(RUN_A))],
    ['orden vencida', () => response(order(RUN_B, {expiresAt: Date.now() - 1}))],
    ['señal cacheada sin autorización actual', () => response(null, 401)],
    ['ID distinto del que notificó el SDK', () => response(order(RUN_B, {commandId: 'd'.repeat(20)}))],
  ])('no detiene B al recibir %s', async (_label, server) => {
    await start();
    await manualStop();
    await start();
    mockNative.stop.mockClear();
    readRequest = async () => server();
    await deliver();
    expect(calls('request', 'GET')).toHaveLength(1);
    expect(mockNative.stop).not.toHaveBeenCalled();
    expect(has('DETENER RECORRIDO')).toBe(true);
    expect(target?.runId).toBe(RUN_B);
    expect(acks()).toEqual([]);
  });

  it('descarta una respuesta válida que llega fuera del presupuesto de ejecución', async () => {
    await start();
    const verification = deferred<Response>();
    readRequest = () => verification.promise;
    await deliver();
    // El reloj de pared avanza sin que se hayan ejecutado temporizadores JS.
    jest.setSystemTime(Date.now() + 4100);
    await act(async () => { verification.resolve(response(order())); });
    expect(mockNative.stop).not.toHaveBeenCalled();
    expect(acks()).toEqual([]);
  });

  it('respeta el cambio de UID mientras se verifica la orden', async () => {
    await start();
    const verification = deferred<Response>();
    readRequest = () => verification.promise;
    await deliver();
    mockUid = 'other-pilot';
    await act(async () => { verification.resolve(response(order())); });
    expect(mockNative.stop).not.toHaveBeenCalled();
    expect(acks()).toEqual([]);
  });

  it('si DETENER manual gana, la respuesta remota de A no detiene B ni se atribuye la parada', async () => {
    await start();
    const verification = deferred<Response>();
    readRequest = () => verification.promise;
    const signalA = listener;
    await deliver();
    await manualStop();
    await start();
    await act(async () => {
      signalA({val: () => COMMAND});
      verification.resolve(response(order()));
    });
    expect(mockNative.stop).toHaveBeenCalledTimes(1);
    expect(mockUpdate.mock.calls).toEqual([[LOCATION, {isActive: false}]]);
    expect(acks()).toEqual([]);
    expect(target?.runId).toBe(RUN_B);
    expect(has('DETENER RECORRIDO')).toBe(true);
  });

  it('si la orden gana, DETENER no duplica el stop; un ACK tardío de A no toca ubicación de B', async () => {
    await start();
    const physicalStop = button('DETENER RECORRIDO');
    const native = deferred<void>();
    const publication = deferred<void>();
    mockNative.stop.mockReturnValueOnce(native.promise);
    mockUpdate.mockReturnValueOnce(publication.promise);
    await deliver();
    await act(async () => { await physicalStop(); });
    expect(mockNative.stop).toHaveBeenCalledTimes(1);
    expect(mockUpdate).not.toHaveBeenCalled();
    await act(async () => { native.resolve(); });
    await start();
    await fix();
    await act(async () => { publication.resolve(); });
    expect(acks()).toEqual([expect.objectContaining({runId: RUN_A, status: 'confirmed'})]);
    expect(mockUpdate.mock.calls.map(([, value]) => value.isActive)).toEqual([false, true]);
    expect(target).toEqual({runId: RUN_B, pilotUid: UID, available: true});
    expect(has('DETENER RECORRIDO')).toBe(true);
  });

  it('conserva el mismo recorrido al recuperarse el watchdog y retira el receptor si falla la recuperación', async () => {
    await start();
    await act(async () => { jest.advanceTimersByTime(40_000); });
    expect(mockNative.start).toHaveBeenCalledTimes(2);
    expect(push).toHaveBeenCalledTimes(1);
    expect(on).toHaveBeenCalledTimes(1);
    expect(off).not.toHaveBeenCalled();
    expect(target?.runId).toBe(RUN_A);
    mockNative.start.mockRejectedValueOnce(new Error('native restart failed'));
    await act(async () => { jest.advanceTimersByTime(40_000); });
    expect(off).toHaveBeenCalledWith('value', listener);
    expect(target).toEqual({runId: RUN_A, pilotUid: UID, available: false});
  });

  it.each(['stop_failed', 'publication_failed'])('informa %s sin ACK exitoso', async status => {
    await start();
    if (status === 'stop_failed') { mockNative.stop.mockRejectedValueOnce(new Error('stop failed')); }
    else { mockUpdate.mockRejectedValueOnce(new Error('firebase failed')); }
    await deliver();
    expect(acks()).toEqual([expect.objectContaining({runId: RUN_A, status})]);
    expect(mockUpdate).toHaveBeenCalledTimes(status === 'stop_failed' ? 0 : 1);
    expect(has(status === 'stop_failed' ? 'DETENER RECORRIDO' : 'INICIAR RECORRIDO')).toBe(true);
    expect(off).toHaveBeenCalledTimes(1);
  });

  it('un alta en conflicto no se reintenta con un ETag nuevo ni instala un receptor', async () => {
    const existing = deferred<Response>();
    fetcher.mockImplementationOnce(() => existing.promise);
    await start();
    target = {runId: RUN_B, pilotUid: UID, available: true};
    etag = '"new"';
    await act(async () => { existing.resolve(response(null, 200, '"old"')); });
    expect(calls('target', 'PUT')).toHaveLength(1);
    expect(calls('target', 'PUT')[0][1]?.headers).toMatchObject({'If-Match': '"old"'});
    expect(target.runId).toBe(RUN_B);
    expect(on).not.toHaveBeenCalled();
    await fix();
    expect(mockUpdate).toHaveBeenCalledWith(LOCATION, expect.objectContaining({isActive: true}));
  });

  it('un retiro que recibe tarde el ETag de A no escribe después de iniciar B', async () => {
    await start();
    const existing = deferred<Response>();
    fetcher.mockImplementationOnce(() => existing.promise);
    await manualStop();
    const a = target;
    const etagA = etag;
    expect(calls('target', 'GET')).toHaveLength(2);
    await start();
    await act(async () => { existing.resolve(response(a, 200, etagA)); });
    expect(calls('target', 'PUT')).toHaveLength(2);
    expect(target).toEqual({runId: RUN_B, pilotUid: UID, available: true});
  });
});
