import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, BackHandler, Text, TextInput, TouchableOpacity } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

import { ProfilePersonalizationScreen } from '../src/features/auth/screen/ProfilePersonalizationScreen';
import { CustomDrawer } from '../src/features/map/components/CustomDrawer';
import { getProfilePresentation } from '../src/features/auth/services/profilePresentation';
import { AvatarPreview } from '../src/features/auth/components/AvatarPreview';
import {
  selectNeedsPersonalization,
  selectPersonalizationResolved,
  useUserStore,
} from '../src/store/userStore';
import { useDrawerStore } from '../src/store/drawerStore';
import { useThemeStore } from '../src/store/themeStore';
import { useBusSkinStore } from '../src/store/busSkinStore';
import { BusSkinSheet } from '../src/features/auth/components/BusSkinSheet';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../src/shared/config/firebase', () => ({
  firebaseAuth: { currentUser: null },
  firebaseDatabase: { ref: jest.fn() },
}));
jest.mock('@react-native-firebase/auth', () => ({
  GoogleAuthProvider: { credential: jest.fn() },
}));
const mockLogEvent = jest.fn();
jest.mock('@react-native-firebase/analytics', () => () => ({ logEvent: mockLogEvent }));
jest.mock('@react-native-firebase/database', () => ({
  ServerValue: { TIMESTAMP: 0 },
}));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {},
}));
jest.mock('../src/features/auth/services/studentLogout', () => ({
  logoutStudent: jest.fn(),
}));
jest.mock('../src/features/map/services/map_service', () => ({
  MapService: { sendFeedback: jest.fn() },
}));
jest.mock('../src/store/drawerStore', () => ({ useDrawerStore: jest.fn() }));
jest.mock('../src/store/themeStore', () => ({ useThemeStore: jest.fn() }));
jest.mock('../src/store/userStore', () => {
  const actual = jest.requireActual('../src/store/userStore');
  return { ...actual, useUserStore: jest.fn() };
});
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));
jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: { getVersion: () => '1.0.0' },
}));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-native-linear-gradient', () => ({
  __esModule: true,
  default: ({ children }: { children: unknown }) => children,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  const animation = {
    duration: () => animation,
    springify: () => animation,
    delay: () => animation,
  };
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (value: unknown) => ({ value }),
    useAnimatedStyle: (updater: () => unknown) => updater(),
    withSpring: (value: unknown) => value,
    withTiming: (value: unknown) => value,
    FadeIn: animation,
    FadeOut: animation,
    Layout: animation,
  };
});

jest.setTimeout(10000);

const mockUseUserStore = useUserStore as unknown as jest.Mock;
const mockUseDrawerStore = useDrawerStore as unknown as jest.Mock;
const mockUseThemeStore = useThemeStore as unknown as jest.Mock;

interface StoreState {
  username: string;
  avatar: string | null;
  faculty: string | null;
  taglineId: string | null;
  email: string;
  logout: jest.Mock;
  savePreferences: jest.Mock;
  omitPersonalization: jest.Mock;
  isSavingPreferences: boolean;
}

let storeState: StoreState;

const setStore = (overrides: Partial<StoreState> = {}) => {
  storeState = {
    username: 'Ana',
    avatar: null,
    faculty: null,
    taglineId: null,
    email: 'ana@example.invalid',
    logout: jest.fn(),
    savePreferences: jest.fn().mockResolvedValue(undefined),
    omitPersonalization: jest.fn().mockResolvedValue(undefined),
    isSavingPreferences: false,
    ...overrides,
  };
  mockUseUserStore.mockImplementation(
    (selector?: (state: StoreState) => unknown) =>
      selector ? selector(storeState) : storeState,
  );
};

const render = async (element: React.ReactElement) => {
  let renderer: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(element);
  });
  return renderer!;
};

const pressText = async (
  renderer: TestRenderer.ReactTestRenderer,
  label: string,
) => {
  const button = renderer.root
    .findAllByType(TouchableOpacity)
    .find(item =>
      item.findAllByType(Text).some(text => text.props.children === label),
    );
  if (!button) throw new Error(`No se encontró el botón ${label}`);
  await act(async () => {
    await button.props.onPress();
  });
};

const pressLabel = async (
  renderer: TestRenderer.ReactTestRenderer,
  label: string,
) => {
  const button = renderer.root
    .findAllByType(TouchableOpacity)
    .find(item => item.props.accessibilityLabel === label);
  if (!button) throw new Error(`No se encontró el control ${label}`);
  await act(async () => {
    await button.props.onPress();
  });
};

const hasText = (renderer: TestRenderer.ReactTestRenderer, label: string) =>
  renderer.root.findAllByType(Text).some(text => text.props.children === label);

const selectFaculty = async (
  renderer: TestRenderer.ReactTestRenderer,
  label: string,
) => {
  await pressLabel(renderer, 'Elegir facultad');
  await pressText(renderer, label);
};

const typeQuery = async (
  renderer: TestRenderer.ReactTestRenderer,
  query: string,
) => {
  const input = renderer.root.findByType(TextInput);
  await act(async () => {
    input.props.onChangeText(query);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  setStore();
  mockUseDrawerStore.mockReturnValue({ isOpen: true, closeDrawer: jest.fn() });
  mockUseThemeStore.mockImplementation(
    (selector?: (state: { isDarkMode: boolean }) => unknown) => {
      const state = { isDarkMode: false, toggleTheme: jest.fn() };
      return selector ? selector(state) : state;
    },
  );
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('presentación del perfil', () => {
  it.each([
    [null, null, 'ESTUDIANTE', null],
    ['hombre-01', null, 'ESTUDIANTE', null],
    [null, 'odontologia', 'Odontología', 'Facultad de Odontología'],
    ['hombre-01', 'odontologia', 'Caza-muelas', 'Facultad de Odontología'],
  ] as const)(
    'combina avatar %s y facultad %s',
    (avatar, faculty, badge, subtitle) => {
      expect(getProfilePresentation(avatar, faculty)).toEqual({
        avatar,
        badge,
        subtitle,
      });
    },
  );

  it('no presenta un personaje a partir del identificador legado', () => {
    expect(getProfilePresentation('ingeniero' as never, null)).toEqual({
      avatar: null,
      badge: 'ESTUDIANTE',
      subtitle: null,
    });
  });

  it('decide la invitación solo con sesión válida y personalización pendiente', () => {
    const state = (overrides: Record<string, unknown>) =>
      ({
        isLoggedIn: false,
        preferences: {},
        hasPendingOmission: false,
        ...overrides,
      } as Parameters<typeof selectNeedsPersonalization>[0]);

    expect(selectNeedsPersonalization(state({ isLoggedIn: true }))).toBe(true);
    expect(selectNeedsPersonalization(state({ isLoggedIn: false }))).toBe(
      false,
    );
    expect(
      selectNeedsPersonalization(
        state({
          isLoggedIn: true,
          preferences: { personalizacionResuelta: true },
        }),
      ),
    ).toBe(false);
    expect(
      selectNeedsPersonalization(
        state({ isLoggedIn: true, hasPendingOmission: true }),
      ),
    ).toBe(false);
    expect(
      selectPersonalizationResolved(state({ hasPendingOmission: true })),
    ).toBe(true);
  });
});

describe('pantalla de personalización', () => {
  it('recorre las cuatro opciones con el mismo retrato y con otros de su categoría', async () => {
    const renderer = await render(<ProfilePersonalizationScreen />);
    await selectFaculty(renderer, 'Facultad de Odontología');
    expect(hasText(renderer, 'Toca un avatar para cambiar tu apodo')).toBe(false);
    for (const [label, expected] of [
      ['Avatar 1', 'CAZA-MUELAS'], ['Avatar 1', 'REY DEL TALADRO'],
      ['Avatar 3', 'MODO BRACKETS'], ['Avatar 3', 'DON COLMILLO'], ['Avatar 2', 'CAZA-MUELAS'],
    ]) {
      await pressLabel(renderer, label);
      expect(hasText(renderer, expected)).toBe(true);
    }
    expect(hasText(renderer, 'Toca un avatar para cambiar tu apodo')).toBe(true);
    await pressText(renderer, 'Guardar y continuar');
    expect(storeState.savePreferences).toHaveBeenCalledWith({
      avatarPreferido: 'hombre-02', facultadPreferida: 'odontologia',
      apodoPreferido: 'caza-muelas', personalizacionResuelta: true,
    });
  });

  it('mantiene el apodo al filtrar, evita repetirlo al cambiar de retrato de categoría y reinicia al cambiar de facultad', async () => {
    setStore({ avatar: 'hombre-01', faculty: 'odontologia' });
    const renderer = await render(<ProfilePersonalizationScreen />);
    await pressText(renderer, 'Femenino');
    expect(hasText(renderer, 'CAZA-MUELAS')).toBe(true);
    await pressLabel(renderer, 'Avatar 1');
    expect(hasText(renderer, 'REINA DEL TALADRO')).toBe(true);
    await pressLabel(renderer, 'Avatar 2');
    expect(hasText(renderer, 'MODO BRACKETS')).toBe(true);
    await selectFaculty(renderer, 'Facultad de Psicología');
    expect(hasText(renderer, 'TE PSICOANALIZO')).toBe(true);
    await pressText(renderer, 'Omitir por ahora');
    expect(storeState.omitPersonalization).toHaveBeenCalledTimes(1);
    expect(storeState.savePreferences).not.toHaveBeenCalled();
  });

  it('permite guardar sin elegir nada y solo marca la resolución', async () => {
    const renderer = await render(<ProfilePersonalizationScreen />);
    expect(hasText(renderer, 'ESTUDIANTE')).toBe(true);

    await pressText(renderer, 'Guardar y continuar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      personalizacionResuelta: true,
    });
  });

  it('permite omitir sin convertir la omisión en elecciones', async () => {
    const renderer = await render(<ProfilePersonalizationScreen />);

    await pressText(renderer, 'Omitir por ahora');

    expect(storeState.omitPersonalization).toHaveBeenCalledTimes(1);
    expect(storeState.savePreferences).not.toHaveBeenCalled();
  });

  it('guarda solo el avatar elegido y mantiene ESTUDIANTE sin facultad', async () => {
    const renderer = await render(<ProfilePersonalizationScreen />);

    await pressLabel(renderer, 'Avatar 2');
    await pressText(renderer, 'Guardar y continuar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      avatarPreferido: 'hombre-02',
      personalizacionResuelta: true,
    });
    expect(hasText(renderer, 'ESTUDIANTE')).toBe(true);
  });

  it('guarda solo la facultad elegida y muestra su nombre con silueta', async () => {
    const renderer = await render(<ProfilePersonalizationScreen />);

    await selectFaculty(renderer, 'Facultad de Odontología');
    await pressText(renderer, 'Guardar y continuar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      facultadPreferida: 'odontologia',
      personalizacionResuelta: true,
    });
    expect(hasText(renderer, 'ODONTOLOGÍA')).toBe(true);
  });

  it('permite volver a la silueta y quitar la facultad', async () => {
    const renderer = await render(<ProfilePersonalizationScreen />);

    await pressLabel(renderer, 'Avatar 1');
    await selectFaculty(renderer, 'Facultad de Odontología');
    expect(hasText(renderer, 'CAZA-MUELAS')).toBe(true);

    await pressLabel(renderer, 'Quitar avatar');
    expect(hasText(renderer, 'ODONTOLOGÍA')).toBe(true);
    await pressLabel(renderer, 'Quitar facultad');
    await pressText(renderer, 'Guardar y continuar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      avatarPreferido: 'silueta-masculina',
      facultadPreferida: 'sin-facultad',
      personalizacionResuelta: true,
    });
    expect(hasText(renderer, 'ESTUDIANTE')).toBe(true);
  });

  it.each([false, true])('quita solo el avatar con la categoría activa (oscuro: %s)', async dark => {
    mockUseThemeStore.mockImplementation(selector => selector({ isDarkMode: dark }));
    setStore({ avatar: 'hombre-01', faculty: 'ciencias-biologicas' });
    const renderer = await render(<ProfilePersonalizationScreen />);
    const preview = () => renderer.root.findAllByType(AvatarPreview)
      .find(item => item.props.variant === 'portrait')?.props.avatar;

    expect(hasText(renderer, 'BICHÓLOGO')).toBe(true);
    await pressText(renderer, 'Femenino');
    expect(preview()).toBe('hombre-01');
    await pressLabel(renderer, 'Quitar avatar');
    expect(preview()).toBe('silueta-femenina');
    expect(hasText(renderer, 'CIENCIAS BIOLÓGICAS')).toBe(true);
    expect(hasText(renderer, 'Quitar avatar')).toBe(false);
    expect(hasText(renderer, 'Predeterminado')).toBe(false);
    expect(storeState.savePreferences).not.toHaveBeenCalled();
    await pressText(renderer, 'Guardar y continuar');
    expect(storeState.savePreferences).toHaveBeenCalledWith({
      avatarPreferido: 'silueta-femenina', personalizacionResuelta: true,
    });
  });

  it('conserva el borrador y permite reintentar cuando falla el guardado', async () => {
    storeState.savePreferences.mockRejectedValueOnce(new Error('offline'));
    const renderer = await render(<ProfilePersonalizationScreen />);

    await pressLabel(renderer, 'Avatar 1');
    await pressText(renderer, 'Guardar y continuar');
    expect(Alert.alert).toHaveBeenCalledWith(
      'No se pudieron guardar los cambios',
      'Comprueba tu conexión e inténtalo de nuevo.',
    );

    await pressText(renderer, 'Guardar y continuar');
    expect(storeState.savePreferences).toHaveBeenCalledTimes(2);
    expect(storeState.savePreferences).toHaveBeenLastCalledWith({
      avatarPreferido: 'hombre-01',
      personalizacionResuelta: true,
    });
  });

  it('evita envíos duplicados mientras el guardado está en curso', async () => {
    let resolveSave: () => void = () => {};
    storeState.savePreferences.mockReturnValue(
      new Promise<void>(resolve => {
        resolveSave = resolve;
      }),
    );
    const renderer = await render(<ProfilePersonalizationScreen />);
    const button = renderer.root
      .findAllByType(TouchableOpacity)
      .find(item =>
        item
          .findAllByType(Text)
          .some(text => text.props.children === 'Guardar y continuar'),
      );
    if (!button) throw new Error('No se encontró Guardar y continuar');

    await act(async () => {
      button.props.onPress();
      button.props.onPress();
    });
    expect(storeState.savePreferences).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave();
    });
  });

  it('trata el botón Atrás de Android como Omitir', async () => {
    let backHandler: (() => boolean) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((
      _event: string,
      handler: () => boolean,
    ) => {
      backHandler = handler;
      return { remove: jest.fn() };
    }) as never);

    await render(<ProfilePersonalizationScreen />);
    expect(backHandler).toBeDefined();

    await act(async () => {
      expect(backHandler!()).toBe(true);
    });
    expect(storeState.omitPersonalization).toHaveBeenCalledTimes(1);
  });
});

describe('selector de facultades', () => {
  it('agrupa las facultades y oculta grupos sin coincidencias al buscar', async () => {
    const renderer = await render(<ProfilePersonalizationScreen />);
    await pressLabel(renderer, 'Elegir facultad');

    expect(hasText(renderer, 'Ciencias de la Salud')).toBe(true);
    expect(hasText(renderer, 'Facultad de Odontología')).toBe(true);

    await typeQuery(renderer, 'Odontología');
    expect(hasText(renderer, 'Ciencias de la Salud')).toBe(true);
    expect(hasText(renderer, 'Facultad de Odontología')).toBe(true);
    expect(hasText(renderer, 'Facultad de Psicología')).toBe(false);
    expect(hasText(renderer, 'Ciencias Básicas')).toBe(false);
    expect(hasText(renderer, 'Ingenierías')).toBe(false);
  });

  it.each(['Farmacia', 'Medicina', 'Veterinaria'])(
    'no ofrece facultades excluidas al buscar %s',
    async term => {
      const renderer = await render(<ProfilePersonalizationScreen />);
      await pressLabel(renderer, 'Elegir facultad');
      await typeQuery(renderer, term);

      expect(hasText(renderer, 'No se encontraron facultades')).toBe(true);
      expect(hasText(renderer, 'Ciencias de la Salud')).toBe(false);
      expect(hasText(renderer, 'Ingenierías')).toBe(false);
    },
  );

  it('interpreta una facultad histórica y permite quitarla explícitamente', async () => {
    setStore({ faculty: 'farmacia-bioquimica' });
    const renderer = await render(<ProfilePersonalizationScreen />);

    expect(hasText(renderer, 'Facultad de Farmacia y Bioquímica')).toBe(true);
    expect(hasText(renderer, 'FARMACIA Y BIOQUÍMICA')).toBe(true);

    await pressLabel(renderer, 'Quitar facultad');
    await pressText(renderer, 'Guardar y continuar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      facultadPreferida: 'sin-facultad',
      personalizacionResuelta: true,
    });
  });

  it('permite sustituir una facultad histórica por una admitida', async () => {
    setStore({ faculty: 'medicina-veterinaria' });
    const renderer = await render(<ProfilePersonalizationScreen />);

    expect(hasText(renderer, 'Facultad de Medicina Veterinaria')).toBe(true);
    await selectFaculty(renderer, 'Facultad de Psicología');
    await pressText(renderer, 'Guardar y continuar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      facultadPreferida: 'psicologia',
      personalizacionResuelta: true,
    });
  });
});

describe('personalización del Burrito desde el Drawer', () => {
  const key = '@burrito_bus_skin';

  beforeEach(async () => {
    await useBusSkinStore.getState().save('original');
    jest.mocked(AsyncStorage.setItem).mockClear();
  });

  it('mantiene el editor de perfil y descarta la selección del bus al cancelar', async () => {
    const renderer = await render(<CustomDrawer />);
    expect(hasText(renderer, 'Personalizar perfil')).toBe(true);
    await pressText(renderer, 'Personalizar El Burrito');
    await pressLabel(renderer, 'Rojo');
    await pressText(renderer, 'Cancelar');
    expect(renderer.root.findAllByType(BusSkinSheet)).toHaveLength(0);
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(mockLogEvent).not.toHaveBeenCalled();

    await pressText(renderer, 'Personalizar El Burrito');
    const original = renderer.root.findAllByType(TouchableOpacity)
      .find(button => button.props.accessibilityLabel === 'Original');
    expect(original?.props.accessibilityState.selected).toBe(true);
    await pressText(renderer, 'Cancelar');
    await pressText(renderer, 'Personalizar perfil');
    expect(hasText(renderer, 'Personaliza tu perfil')).toBe(true);
  });

  it('guarda solo en el dispositivo y registra únicamente el cambio confirmado', async () => {
    const renderer = await render(<CustomDrawer />);
    mockLogEvent.mockRejectedValueOnce(new Error('analytics unavailable'));
    await pressText(renderer, 'Personalizar El Burrito');
    await pressLabel(renderer, 'Rojo');
    await pressText(renderer, 'Guardar');
    expect(renderer.root.findAllByType(BusSkinSheet)).toHaveLength(0);
    expect(await AsyncStorage.getItem(key)).toBe('rojo');
    expect(storeState.savePreferences).not.toHaveBeenCalled();
    expect(mockLogEvent).toHaveBeenCalledWith('bus_skin_cambiada', { skin: 'rojo' });

    await pressText(renderer, 'Personalizar El Burrito');
    await pressText(renderer, 'Guardar');
    expect(mockLogEvent).toHaveBeenCalledTimes(1);
    expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  });

  it('mantiene el modal y el borrador tras un error de almacenamiento', async () => {
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk unavailable'));
    const renderer = await render(<CustomDrawer />);
    await pressText(renderer, 'Personalizar El Burrito');
    await pressLabel(renderer, 'Rojo');
    await pressText(renderer, 'Guardar');
    expect(hasText(renderer, 'No se pudo guardar la selección. Inténtalo de nuevo.')).toBe(true);
    expect(useBusSkinStore.getState().skin).toBe('original');
    expect(mockLogEvent).not.toHaveBeenCalled();

    await pressText(renderer, 'Guardar');
    expect(renderer.root.findAllByType(BusSkinSheet)).toHaveLength(0);
    expect(useBusSkinStore.getState().skin).toBe('rojo');
  });
});

describe('edición desde el Drawer', () => {
  const openEditor = async (renderer: TestRenderer.ReactTestRenderer) => {
    await pressText(renderer, 'Personalizar perfil');
    expect(hasText(renderer, 'Personaliza tu perfil')).toBe(true);
  };

  it('presenta la elección confirmada, descarta la rotación al cancelar y puede guardar solo el apodo', async () => {
    setStore({ avatar: 'hombre-01', faculty: 'odontologia', taglineId: 'modo-brackets' });
    const renderer = await render(<CustomDrawer />);
    expect(hasText(renderer, 'MODO BRACKETS')).toBe(true);
    await openEditor(renderer);
    await pressLabel(renderer, 'Avatar 1');
    expect(hasText(renderer, 'DON COLMILLO')).toBe(true);
    await pressText(renderer, 'Cancelar');
    expect(hasText(renderer, 'DON COLMILLO')).toBe(false);
    expect(storeState.savePreferences).not.toHaveBeenCalled();
    await openEditor(renderer);
    await pressLabel(renderer, 'Avatar 1');
    await pressText(renderer, 'Guardar');
    expect(storeState.savePreferences).toHaveBeenCalledWith({ apodoPreferido: 'don-colmillo' });
  });

  it.each([
    ['Quitar avatar', { avatarPreferido: 'silueta-masculina' }],
    ['Quitar facultad', { facultadPreferida: 'sin-facultad' }],
  ] as const)('elimina el apodo del borrador al pulsar %s', async (label, changes) => {
    setStore({ avatar: 'hombre-01', faculty: 'odontologia', taglineId: 'modo-brackets' });
    const renderer = await render(<CustomDrawer />);
    await openEditor(renderer);
    await pressLabel(renderer, label);
    expect(hasText(renderer, 'Toca un avatar para cambiar tu apodo')).toBe(false);
    expect(hasText(renderer, label === 'Quitar avatar' ? 'ODONTOLOGÍA' : 'ESTUDIANTE')).toBe(true);
    await pressText(renderer, 'Guardar');
    expect(storeState.savePreferences).toHaveBeenCalledWith({ ...changes, apodoPreferido: null });
  });

  it('conserva el apodo fijo histórico al pulsar retratos', async () => {
    setStore({ avatar: 'hombre-01', faculty: 'medicina-san-fernando' });
    const renderer = await render(<CustomDrawer />);
    await openEditor(renderer);
    await pressLabel(renderer, 'Avatar 2');
    expect(hasText(renderer, 'MODO GUARDIA')).toBe(true);
    expect(hasText(renderer, 'Toca un avatar para cambiar tu apodo')).toBe(false);
    await pressText(renderer, 'Guardar');
    expect(storeState.savePreferences).toHaveBeenCalledWith({ avatarPreferido: 'hombre-02' });
  });

  it('cancelar descarta el borrador y no guarda', async () => {
    const renderer = await render(<CustomDrawer />);
    await openEditor(renderer);
    await pressLabel(renderer, 'Avatar 1');
    await pressText(renderer, 'Femenino');
    await pressLabel(renderer, 'Quitar avatar');
    await pressText(renderer, 'Cancelar');

    expect(storeState.savePreferences).not.toHaveBeenCalled();
    expect(hasText(renderer, 'Personaliza tu perfil')).toBe(false);

    await openEditor(renderer);
    const avatar = renderer.root
      .findAllByType(TouchableOpacity)
      .find(item => item.props.accessibilityLabel === 'Avatar 1');
    expect(avatar?.props.accessibilityState?.selected).toBe(false);
  });

  it('guardar envía el cambio y cierra el editor al confirmar', async () => {
    const renderer = await render(<CustomDrawer />);
    await openEditor(renderer);
    await pressLabel(renderer, 'Avatar 2');
    await pressText(renderer, 'Guardar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      avatarPreferido: 'hombre-02',
    });
    expect(hasText(renderer, 'Personaliza tu perfil')).toBe(false);
  });

  it('envía solo la facultad modificada desde el Drawer', async () => {
    const renderer = await render(<CustomDrawer />);
    await openEditor(renderer);
    await selectFaculty(renderer, 'Facultad de Odontología');
    await pressText(renderer, 'Guardar');

    expect(storeState.savePreferences).toHaveBeenCalledWith({
      facultadPreferida: 'odontologia',
    });
  });

  it('conserva el editor abierto y el borrador si el guardado falla', async () => {
    storeState.savePreferences.mockRejectedValueOnce(new Error('offline'));
    const renderer = await render(<CustomDrawer />);
    await openEditor(renderer);
    await pressLabel(renderer, 'Avatar 1');
    await pressText(renderer, 'Guardar');

    expect(Alert.alert).toHaveBeenCalledWith(
      'No se guardaron los cambios',
      'Comprueba tu conexión e inténtalo de nuevo.',
    );
    expect(hasText(renderer, 'Personaliza tu perfil')).toBe(true);
    const avatar = renderer.root
      .findAllByType(TouchableOpacity)
      .find(item => item.props.accessibilityLabel === 'Avatar 1');
    expect(avatar?.props.accessibilityState?.selected).toBe(true);
  });

  it.each([
    [null, null, 'ESTUDIANTE'],
    ['hombre-01', null, 'ESTUDIANTE'],
    [null, 'odontologia', 'ODONTOLOGÍA'],
    ['hombre-01', 'odontologia', 'CAZA-MUELAS'],
  ] as const)(
    'presenta avatar %s y facultad %s como %s',
    async (avatar, faculty, badge) => {
      setStore({ avatar, faculty });
      const renderer = await render(<CustomDrawer />);
      expect(hasText(renderer, badge)).toBe(true);
    },
  );

  it('interpreta una facultad histórica desde el Drawer', async () => {
    setStore({ faculty: 'medicina-san-fernando' });
    const renderer = await render(<CustomDrawer />);
    expect(hasText(renderer, 'MEDICINA SAN FERNANDO')).toBe(true);
  });
});
