# CENTRAL — AGENTS.md

## 1. Alcance

Panel administrativo (SPA) de perfiles de conductores, catálogo de buses, bus operativo, programación mensual y administradores. Integra la consulta de PULSO. No captura GPS ni dibuja el mapa. Consultar [reglas comunes](../AGENTS.md) y [flujo de trabajo](../docs/engineering/workflow.md) antes de modificar código.

## 2. Comandos

Consultar [desarrollo](README.md#desarrollo), [build](README.md#build-y-vista-previa-local) y [lint](README.md#linting). El build incluye `tsc -b`. `npm run test:r02` cubre calendario y selección mensual. Para PULSO, usar únicamente las comprobaciones pertinentes del [README](README.md#pruebas-y-comprobaciones-previas). El modo `t04-local` aísla Firebase; no restaura el escritor diario eliminado.

## 3. Arquitectura mínima

`main.tsx` → `App.tsx` (auth gate) → `AdminNavigator` → pantallas del panel. Rutas: `/` redirige a `/pulso` (pantalla inicial), `/programacion-mensual`, `/choferes`, `/buses` y `/admins`; las rutas desconocidas redirigen a `/pulso`.

| Archivo | Responsabilidad |
|---|---|
| `src/features/admin/services/admin_service.ts` | CRUD de perfiles y buses, bus operativo y administradores |
| `src/features/admin/services/monthlySchedule.ts` | Guardado conjunto de programación y directorio mensual |
| `src/features/admin/services/admin_check.ts` | Autoriza por `/administradores/{uid}` |
| `src/shared/utils/timeout.ts`, `src/shared/utils/dni.ts` | Timeout de lecturas y normalización/validación del DNI |
| `src/shared/config/env.ts` | Validación de las variables `VITE_FIREBASE_*` y del origen de PULSO |

Usar los componentes y tokens existentes en `src/styles/`; tema claro con cian `#00AEEF`, gris `#F5F5F5`, fondo blanco y texto `#222222`.

## 4. Flujo de auth y autorización

`onAuthStateChanged` → sin sesión: LoginScreen; con sesión: `checking` → administrador, denegado o error. No mostrar «No autorizado» durante `checking`. El nodo `/administradores/{uid}` debe existir; `PERMISSION_DENIED` es denegación, mientras que red o timeout (10 s) son error recuperable. No quitar el timeout ni deducir el rol del correo o de la UI.

## 5. Reglas críticas

- **Perfiles:** validar DNI de ocho dígitos; crear solo el nodo de perfil. No crear cuentas Auth individuales ni reintroducir `/choferes_uids`, `/asignaciones` o directorio diario. Desactivar no borra el perfil, no reescribe la programación guardada y no altera el GPS ni la autorización técnica.
- **Administradores:** el alta mantiene `{dni}@admin.com` y una app Auth temporal con `inMemoryPersistence` para no reemplazar la sesión actual. El bootstrap del primer administrador y la baja de cuentas Auth son manuales. Borrar un administrador desde CENTRAL elimina solo su nodo RTDB.
- **Programación mensual:** ofrecer `activo:true` para nuevas selecciones y conservar inactivos ya guardados. Guardar ambos nodos en un `update()` raíz; el directorio contiene solo nombres visibles con claves opacas. Conservar la comprobación de sesión y la cola local, que no coordina pestañas. No convertir la programación en requisito para iniciar GPS.
- **Buses:** normalizar placa; crear o borrar catálogo y ubicación conjuntamente, con `isActive:false` al crear. Proteger de borrado el bus operativo. El bus previsto del mes no cambia `/busOperativo`.
- **Autorización técnica:** no escribir `/pilotos` desde CENTRAL. Ver [esquema R11](../docs/architecture/firebase-schema.md) y [flujo administrativo](../docs/architecture/flows.md#56-flujo-administrativo).
- **Entorno:** no leer `.env` protegido. `VITE_PULSO_API_ORIGIN` se valida al abrir PULSO; en desarrollo puede usarse el proxy `/api/pulso`. No dar a Actualizar efectos de escritura o evaluación.
- **Entrega:** consultar la [política de versionado](../docs/engineering/versioning-and-releases.md#8-central-y-pulso). No desplegar sin autorización.

## 6. Verificación

Limitarla al alcance. En cambios operativos, comprobar el auth gate, la alta de perfiles sin cuenta individual, la selección mensual sin perder registros previos y la protección del bus operativo. Para PULSO, consultar su [contrato](../docs/architecture/pulso.md). Mantener sincronizada la documentación afectada según [AGENTS.md §7](../AGENTS.md#7-documentación-afectada).
