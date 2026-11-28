# PILOTO — AGENTS.md

## 1. Alcance

Esta app es un **productor de GPS Android**: captura coordenadas y las escribe
en Firebase RTDB. Las reglas comunes están en `../AGENTS.md` y el procedimiento
en `../docs/engineering/workflow.md`; consultalos antes de modificar código. Si no están
disponibles, informalo y no asumas que fueron cargados.

Un error silencioso aquí no produce un crash: el bus simplemente desaparece del
mapa de los estudiantes. Ante la duda: modificar menos, preguntar antes de
asumir, mantener el ciclo de tracking intacto y no hacer refactors no
solicitados.

---

## 2. Comandos

Consultá la [configuración](README.md#setup) y los [comandos](README.md#scripts)
en el README.

Prettier: `singleQuote`, `arrowParens: 'avoid'`, `trailingComma: 'all'`.
No hay script de typecheck ni archivo `.env`.

---

## 3. Arquitectura mínima

```
index.js → DriverApp.tsx (sesión y autorización técnica)
         → PilotAccessScreen (cuenta/PIN) | SendCoordinates + MonthlyDrivers
```

| Archivo | Rol |
|---------|-----|
| `SendCoordinates.tsx` | **Crítico**: tracking, permisos, GPS, debug |
| `firebase_service.ts` | Escritura RTDB |
| `pilotAccess.ts`, `pilotTripAccess.ts` | Verificación técnica y resolución de placa para INICIAR |
| `PilotPinPackage.kt` | PIN local protegido por Android Keystore |

PILOTO lee `/busOperativo` y el directorio mensual por mes de Lima; escribe en `/ubicacion_buses/{busId}`. No consulta asignaciones diarias ni autentica conductores individuales. Ver [tracking §8](../docs/architecture/tracking.md#8-ciclo-de-vida-del-tracking) y [esquema R11](../docs/architecture/firebase-schema.md).

Ciclo: cuenta técnica → PIN → INICIAR → permisos Android → verifica sesión y placa → foreground service → DETENER. Seleccionar un nombre es opcional y no interviene en ese ciclo.

---

## 4. Reglas críticas

### 4.1 Ciclo de tracking

- **No modifiques** `locationTask` sin entender el ciclo: corre dentro del
  `BackgroundJob` y sus errores dejan el tracking inoperativo sin aviso en la
  UI. Leé `../docs/architecture/tracking.md` §8 antes.
- **No confíes** en un cierre limpio: no hay `onDisconnect`. DETENER RECORRIDO es
  la única fuente de verdad para `isActive: false`. Si el proceso muere de forma
  anormal, `isActive` puede quedar en `true`; el watchdog reintenta dentro del
  proceso, pero no cubre la terminación del proceso.
- `stopProcess` no cierra sesión. BLOQUEAR APP vuelve al PIN cuando el motor está libre; un relevo no debe interrumpir el GPS. La confirmación remota de `false` es independiente de la parada local.

### 4.2 Foreground Service

- Requiere `foregroundServiceType="location"` en AndroidManifest, permisos y
  opciones JS. Si falta uno, Android 14 crashea en runtime.
- **No modifiques** `stopWithTask="false"`: evita que Android mate el servicio al
  cerrar la app sin escribir `isActive: false`.

### 4.3 Permisos

- **No cambies el orden**: `POST_NOTIFICATIONS` → `ACCESS_FINE_LOCATION` →
  `ACCESS_BACKGROUND_LOCATION`, cada uno con early return. Alterar la secuencia
  puede omitir un permiso.
- **No elimines** la validación de `busId`: sin ella el servicio arranca sin bus
  asignado y escribe en `/ubicacion_buses/null`.

### 4.4 Configuración GPS

- **No modifiques** los valores sin justificación: `interval: 3000`,
  `enableHighAccuracy: true`. Impacta batería, precisión y frecuencia.

### 4.5 Escritura y persistencia

- **No reactives** persistence (ADR-003): Firebase reenvía ubicaciones viejas en
  ráfaga al reconectar.
- **No agregues** una cola de reintentos: sin persistencia, el siguiente pulso
  (3 s) reemplaza la posición fallida; una cola reintroduce la ráfaga.
- **No abras** una segunda ruta de escritura: GPS y heartbeat deben usar el mismo
  `writeLocation()`.

### 4.6 Heartbeat y watchdog

- **No elimines ni muevas** el heartbeat de 8 s (`HEARTBEAT_INTERVAL_MS`, dentro
  de `locationTask`). Garantiza publicaciones periódicas cuando el GPS no emite
  (bus quieto); sin él, el bus cruza el umbral de expiración de El Burrito (C4.6) y
  el watchdog puede reiniciar en falso. Ver ADR-019.
- **No elimines** `keepAlive` ni el watchdog de C3. `keepAlive` vigila que el
  `BackgroundJob` siga corriendo; el watchdog detecta 30 s sin pulso
  `PRO_LOCATION_PULSE`, reinicia y, si falla, detiene la UI y avisa al conductor
  (Alert + banner). No alterar sin pasar por el backlog.

### 4.7 Autenticación

- `SendCoordinates.tsx` importa `auth` de forma estática
  (`import auth from '@react-native-firebase/auth'`). El `import()` dinámico en
  `stopProcess` se eliminó al separar el logout en un botón independiente. No
  revertir a import dinámico.
- Mantener separados cuenta Auth técnica, PIN local y autorización R11. No leer `/pilotos` desde el cliente ni sustituir la comprobación remota por el estado local. Conservar el respaldo offline acotado al mismo UID y día, y la placa fijada para GPS y DETENER.

### 4.8 Marcadores de historial

- **No elimines** los comentarios `// T11:` de `SendCoordinates.tsx`: rastrean
  refactors anteriores en líneas críticas.

---

## 5. Verificación

- `npm run lint` sin errores nuevos.
- Sin `console.log` temporales.
- Ciclo técnico intacto (autorización y PIN → inicio → publicación → parada → bloqueo).
- Foreground Service consistente en los tres lugares si se modificó.
- Documentación sincronizada según `../AGENTS.md` §7.
