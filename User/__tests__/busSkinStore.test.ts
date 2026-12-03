import AsyncStorage from '@react-native-async-storage/async-storage';
import type { useBusSkinStore } from '../src/store/busSkinStore';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const key = '@burrito_bus_skin';
const read = jest.mocked(AsyncStorage.getItem);
const write = jest.mocked(AsyncStorage.setItem);

const freshStore = () => {
  let store!: typeof useBusSkinStore;
  jest.isolateModules(() => {
    store = require('../src/store/busSkinStore').useBusSkinStore;
  });
  return store;
};

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

it('persiste localmente y restaura tras crear una nueva instancia', async () => {
  const store = freshStore();
  expect(store.getState().skin).toBe('original');
  await expect(store.getState().save('rojo')).resolves.toBe(true);
  expect(write).toHaveBeenCalledWith(key, 'rojo');

  const restarted = freshStore();
  expect(restarted.getState().skin).toBe('original');
  await Promise.all([restarted.getState().restore(), restarted.getState().restore()]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(restarted.getState().skin).toBe('rojo');
  await expect(restarted.getState().save('rojo')).resolves.toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
});

it.each([null, 'burro', '{malformado'])('usa Original al recuperar %p', async value => {
  read.mockResolvedValueOnce(value);
  const store = freshStore();
  await store.getState().restore();
  expect(store.getState().skin).toBe('original');
});

it('usa Original cuando falla la lectura y permite guardarlo explícitamente', async () => {
  read.mockRejectedValueOnce(new Error('read failed'));
  const store = freshStore();
  await store.getState().restore();
  expect(store.getState().skin).toBe('original');
  await expect(store.getState().save('original')).resolves.toBe(false);
  expect(write).toHaveBeenCalledWith(key, 'original');
});

it.each([['rojo', 'original'], ['original', 'rojo']] as const)(
  'una lectura tardía no reemplaza el guardado de %s con %s',
  async (selected, stale) => {
    let finishRead!: (value: string) => void;
    read.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }));
    const store = freshStore();
    const restoring = store.getState().restore();
    await store.getState().save(selected);
    finishRead(stale);
    await restoring;
    expect(store.getState().skin).toBe(selected);
    expect(write).toHaveBeenCalledWith(key, selected);
  },
);

it('mantiene la selección si falla la escritura y acepta un reintento', async () => {
  write.mockRejectedValueOnce(new Error('write failed'));
  const store = freshStore();
  await expect(store.getState().save('rojo')).rejects.toThrow('write failed');
  expect(store.getState().skin).toBe('original');
  await expect(store.getState().save('rojo')).resolves.toBe(true);
  expect(store.getState().skin).toBe('rojo');
});

it('espera la escritura antes de aplicar el icono y procesa los guardados en orden', async () => {
  let finishWrite!: () => void;
  write.mockReturnValueOnce(new Promise(resolve => { finishWrite = resolve; }));
  const store = freshStore();
  const red = store.getState().save('rojo');
  const original = store.getState().save('original');
  await Promise.resolve();
  expect(store.getState().skin).toBe('original');
  expect(write).toHaveBeenCalledTimes(1);
  finishWrite();
  await expect(red).resolves.toBe(true);
  await expect(original).resolves.toBe(true);
  expect(store.getState().skin).toBe('original');
  expect(write).toHaveBeenNthCalledWith(2, key, 'original');
});
