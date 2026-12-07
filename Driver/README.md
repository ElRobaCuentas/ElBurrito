# PILOTO

Aplicación móvil para los conductores del sistema de transporte
universitario "Oficina de Transportes" de la UNMSM. Captura coordenadas
GPS y las transmite en tiempo real a Firebase Realtime Database.

Es una de las aplicaciones del ecosistema con permisos de escritura sobre
los nodos de tracking. Está diseñada para ejecutarse en dispositivos
Android dedicados instalados en los buses.

**PILOTO es de uso exclusivo de conductores**: su única función es capturar GPS y
escribirlo en RTDB. El teléfono operativo se comparte entre conductores y usa una cuenta técnica protegida por PIN local. No incluye panel administrativo. La gestión de
perfiles, programación mensual y bus operativo se realiza desde
**CENTRAL**.

## Stack Principal

| Capa | Tecnología |
|------|-----------|
| Framework | React Native 0.83.1 (CLI) |
| Lenguaje | TypeScript |
| Base de datos | Firebase Realtime Database + Auth (23.8.x) |
| Foreground Service | `react-native-background-actions` |
| Geolocalización | `@react-native-community/geolocation` 3.4.x |

## Requisitos de Plataforma

- **SDK de Android**: `compileSdkVersion` 36 y `targetSdkVersion` 34
  (Android 14), según `android/build.gradle`. El target no es la versión
  mínima de instalación.
- **Foreground Service**: el servicio de rastreo utiliza el tipo
  `location`, que debe declararse en tres lugares:
  - `AndroidManifest.xml`: `android:foregroundServiceType="location"`
  - Permisos: `android.permission.FOREGROUND_SERVICE_LOCATION`
  - Tiempo de ejecución: `foregroundServiceType: ['location']`
- **Permisos obligatorios**:
  - `POST_NOTIFICATIONS` (API 33+)
  - `ACCESS_FINE_LOCATION`
  - `ACCESS_BACKGROUND_LOCATION`
- **Min SDK**: 24
- **Dispositivo físico**: el emulador no proporciona GPS real ni
  foreground services fiables.

## Setup

```bash
npm install
```

Se necesita `android/app/google-services.json` correspondiente al proyecto
Firebase usado para desarrollo; no asumir que una copia contiene una
configuración válida para otro entorno.

No se requiere archivo `.env`. El cliente usa `google-services.json` para configurar la app Firebase; el acceso técnico fuera del laboratorio requiere que Firebase exponga una `databaseURL` HTTPS en las opciones. Las credenciales de la cuenta técnica se ingresan en PILOTO, no en archivos del repositorio.

**iOS no está soportado.** El Foreground Service tipo `location` depende
de APIs nativas de Android que no existen en iOS. Esta app es
Android-only y no está probada en iOS.

## Scripts

| Acción | Comando |
|--------|---------|
| Metro dev server | `npm start` |
| Compilar Android | `npm run android` |
| Tests | `npm test -- --runInBand --ci` |
| Lint | `npm run lint` |
| Logs Android (PowerShell) | `adb logcat \| Select-String RNBackground` |
| Formatear un archivo | `npx prettier --write <file>` |

La suite estándar es `npm test -- --runInBand --ci`.
`jest.config.js` contiene las excepciones de transformación para React Native y
las dependencias ESM; no requiere flags adicionales.

## PILOTO de laboratorio para CRONO

Las compilaciones `debug` de laboratorio usan el proyecto ficticio
`demo-el-burrito-i03i04`, no la configuración operativa. Auth, RTDB y las
lecturas REST usan el emulador local, sin fallback a producción. El manifiesto
de laboratorio deshabilita la recolección y retira el registro de Crashlytics.
No existe variante lab `release`.

| Variante | Propiedades Gradle | Host desde Android |
|----------|--------------------|-------------------|
| Lab en emulador Android | `-PpilotLab=true` | `10.0.2.2`: Auth 9099 y RTDB 9000 |
| Lab USB en teléfono físico | `-PpilotLab=true -PpilotLabUsb=true` | `localhost`: Auth 9099 y RTDB 9000 mediante `adb reverse` |

Ambas variantes comparten `applicationId` `com.burritodriverapp.lab` y firma
debug. Instalar una sobre la otra sustituye la aplicación y puede conservar su
sesión Auth y PIN local; no son instalaciones independientes. El paquete
operativo es `com.burritodriverapp`. El ajuste de `firebase.json` evita el
remapeo automático de `localhost` en el SDK; la variante de emulador indica
`10.0.2.2` explícitamente.

### Procedimiento experimental USB

El responsable ejecuta cada bloque desde la carpeta indicada, con un dispositivo
USB autorizado y los requisitos de [FirebaseLab](../FirebaseLab/README.md#requisitos).
Usar una instancia dedicada y mantener abiertos FirebaseLab y Metro durante la
prueba. No ejecutar el seed directamente.

1. Desde la raíz del monorepo, iniciar el escenario y esperar `Fixture T07-B listo`:

   ```powershell
   node FirebaseLab/lab.js t07-b
   ```

2. En otra terminal, desde `Driver/android/`, compilar el APK de laboratorio:

   ```powershell
   .\gradlew.bat assembleDebug "-PpilotLab=true" "-PpilotLabUsb=true"
   ```

3. Desde `Driver/`, comprobar el dispositivo, instalar el APK y establecer los
   túneles (si hay varios dispositivos, seleccionar el correspondiente con `adb -s`):

   ```powershell
   adb devices
   adb install -r android/app/build/outputs/apk/debug/app-debug.apk
   adb reverse tcp:9099 tcp:9099
   adb reverse tcp:9000 tcp:9000
   adb reverse tcp:8081 tcp:8081
   adb reverse --list
   ```

4. Desde `Driver/`, iniciar Metro con `npm start`. En el teléfono, abrir
   **PILOTO Lab USB**, ingresar con la cuenta ficticia del fixture, configurar o
   desbloquear el PIN y conceder los permisos requeridos. La cuenta, el bus y
   las condiciones de carga están en [FirebaseLab — T07-B](../FirebaseLab/README.md#escenario-t07-b-para-crono).
5. Desde `Crono/`, iniciar `.\.venv\Scripts\python.exe -m collector collect --mode experimental`
   antes de pulsar **INICIAR**. Al terminar, pulsar **DETENER** y cerrar el
   recopilador con Ctrl+C; detener FirebaseLab con Ctrl+C en su terminal.
   `isActive=false` no cierra por sí solo la sesión de CRONO.

La prueba física T07-B se resume en la [bitácora de CRONO](../Crono/docs/BITACORA.md#2026-12-06--t07-b-validación-experimental-con-gps-físico).
Antes de distribuir un nuevo APK operativo, corresponde compilarlo y verificar
su identidad y firma según el [procedimiento de entrega](../docs/engineering/versioning-and-releases.md#4-compilar-y-verificar-el-artefacto).
Esa verificación pendiente no bloquea T08.

## Estructura del Código

```
src/
├── DriverApp.tsx              # Entrypoint, auth gate
├── screen/
│   ├── PilotAccessScreen.tsx   # Acceso técnico, configuración y desbloqueo por PIN
│   ├── MonthlyDrivers.tsx     # Nombres del mes y selección visual opcional
│   └── SendCoordinates.tsx    # Arranque, parada, permisos y motor GPS
└── services/
    ├── pilotAccess.ts         # Autorización técnica y acceso al PIN nativo
    ├── pilotTripAccess.ts      # Bus operativo y respaldo de inicio en memoria
    └── firebase_service.ts    # Escritura a RTDB (tracking)
```

## Flujo de Tracking

```
Cuenta técnica → PIN local
    ↓
Directorio mensual (selección visual opcional)
    ↓
INICIAR → permisos Android → verifica /busOperativo y fija la placa
    ↓
Inicia Foreground Service (tipo location)
    ↓
watchPosition captura GPS cada ~3s
    ↓
Firebase RTDB (/ubicacion_buses/{busId})
    ↓
El Burrito (vía listener propio)
```

Para el detalle del payload y la estructura del nodo de tracking,
consultar el [esquema Firebase](../docs/architecture/firebase-schema.md).

## Estado de Implementación

- Cuenta técnica, PIN local y directorio mensual. Los relevos no requieren cerrar sesión ni detener el GPS.
- Bus operativo configurado en CENTRAL. Una ejecución conserva su placa hasta DETENER; el siguiente inicio comprueba el bus seleccionado.
- Rastreo GPS continuo con foreground service.
- Servicio de ubicación con las declaraciones requeridas para Android 14;
  esto no garantiza compatibilidad con todos los dispositivos.
- Tracking en segundo plano con heartbeat y watchdog. La conexión, los
  permisos o la terminación del proceso pueden interrumpir las publicaciones;
  el watchdog intenta recuperar fallos mientras el proceso sigue vivo.
- Detención remota desde PULSO para un recorrido activo, con confirmación de
  PILOTO y límites de presencia documentados.

Android **1.2.0 (3)**: compilación release, instalación y pruebas físicas de detención remota confirmadas en Samsung Galaxy A20s; la validación prolongada en el Motorola operativo sigue pendiente y no bloquea la operación. La firma oficial y su verificación están en el [procedimiento de entrega](../docs/engineering/versioning-and-releases.md#4-compilar-y-verificar-el-artefacto). Ver también [estado de entrega](../docs/engineering/versioning-and-releases.md#12-estado-de-la-simplificación-operativa) y [ciclo de tracking](../docs/architecture/tracking.md#8-ciclo-de-vida-del-tracking), con respaldo de inicio offline y límites de recuperación.

**Pendiente**: geofencing. La programación mensual no implementa control de turnos.

## Documentación Relacionada

La documentación compartida vive en `../docs/`, dentro del monorepo. El
reporte de recuperación de compilación pertenece a este componente y conserva
el contexto histórico del incidente, no una certificación de builds actuales.

| Documento | Propósito |
|-----------|-----------|
| [Versionado y publicación](../docs/engineering/versioning-and-releases.md) | Procedimiento previsto de entregas y actualizaciones mediante APK privada. |
| [Recuperación de compilación](docs/build-recovery-report.md) | Incidente de julio de 2026 y workaround de geolocation. |
| [Arquitectura](../docs/architecture/overview.md) | Flujo de datos y ciclo de vida del tracking. |
| [Esquema Firebase](../docs/architecture/firebase-schema.md) | Nodos y payloads de la RTDB. |
| [AGENTS.md](AGENTS.md) | Convenciones e instrucciones para asistentes IA. |
| [Roadmap](../docs/planning/roadmap.md) | Trabajo planificado después del MVP. |
| [Diagnóstico](../docs/diagnostics/troubleshooting.md) | Problemas conocidos. |
| [Decisiones](../docs/adr/README.md) | Decisiones de arquitectura (ADR). |
| [Bugs resueltos](../docs/diagnostics/resolved-bugs/) | Historial de correcciones. |
