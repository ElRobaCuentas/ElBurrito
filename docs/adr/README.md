# Decisiones de Arquitectura — Ecosistema El Burrito

## 1. Propósito

Este índice reúne las decisiones de arquitectura (ADR) relevantes del
ecosistema. Cada registro enlazado explica el problema, las alternativas
consideradas y el razonamiento detrás de la solución adoptada.

No es un manual técnico ni un changelog. Las decisiones aquí documentadas
responden a la pregunta: **¿por qué está hecho así?**

La implementación actual, la evidencia de integración y los límites de
validación se indican cuando aportan contexto a la decisión; los contratos
detallados y los procedimientos viven en los documentos referenciados.

## 2. Convenciones del Documento

Cada ADR conserva la decisión original y, cuando corresponde, notas de
evolución posteriores. La estructura de referencia es:

- **Estado**: situación actual de la decisión (`Vigente`, `Sustituida`,
  `Experimental`, `Pendiente` o `Histórica`).
- **Contexto**: situación que originó la decisión.
- **Decisión**: qué se decidió y cómo se implementó.
- **Alternativas consideradas**: opciones evaluadas y descartadas.
- **Consecuencias**: impacto positivo, negativo y límites.
- **Referencias**: documentos relacionados.

Los estados del índice describen la vigencia de la decisión. Los cuerpos
conservan el estado histórico (`Aceptada`, `Planeada`, etc.) cuando forma
parte del registro original. Los estados no describen el grado de
implementación ni la validación física: una integración en Git no acredita
una prueba de campo, y una decisión aceptada no convierte por sí sola una
funcionalidad planificada en implementada.

## 3. Índice de decisiones

| ADR | Tema | Estado actual |
|---|---|---|
| ADR-003 | Persistencia local de Firebase | Vigente, con precisión |
| ADR-004 | Arquitectura serverless directa | Vigente |
| ADR-005 | Estado con Zustand | Vigente |
| ADR-006 | Separación de apps móviles | Vigente, ampliada por ADR-025 |
| ADR-007 | Comunicación por RTDB | Vigente |
| ADR-008 | Foreground Service | Vigente |
| ADR-009 | Autenticación segmentada por roles | Sustituida por ADR-017 y ADR-025 |
| ADR-010 | Gestión manual del tracking | Sustituida por ADR-026 |
| ADR-011 | Instancia secundaria de Auth | Sustituida por ADR-025 |
| ADR-012 | PILOTO solo Android | Vigente |
| ADR-013 | Geofencing con Punto Cero Dinámico | Pendiente (post-MVP) |
| ADR-014 | Backend propio | Pendiente (visión, sin ejecución aprobada) |
| ADR-015 | Dashboard web de flota y analítica | Pendiente; administración parcial en CENTRAL |
| ADR-016 | Listener multi-bus | Vigente |
| ADR-017 | Antiguo panel admin en la app de conductores y autorización UID | Sustituida parcialmente por ADR-025; autorización UID vigente |
| ADR-018 | Inicialización asíncrona de SecondaryApp | Histórica; implementación sustituida por ADR-025 |
| ADR-019 | Heartbeat de presencia | Vigente, validación actualizada |
| ADR-020 | Estrategia C de movimiento | Experimental |
| ADR-021 | Splash nativo único | Vigente |
| ADR-022 | Retiro de «Seguir Bus» | Vigente |
| ADR-023 | Autorización GPS por UID→DNI | Histórica; sustituida por autorización técnica R11 |
| ADR-024 | Auditoría de asignaciones y «desactivar» | Auditoría diaria histórica; conservar perfiles al desactivar sigue vigente |
| ADR-025 | Migración a CENTRAL y dominios por rol | Separación administrativa vigente; login individual de conductor retirado |
| ADR-026 | Separación detener recorrido/logout | Separación vigente; el control habitual de PILOTO es bloqueo por PIN, no logout |
| ADR-027 | Turnos informativos y un bus por conductor/fecha | Histórica; ADR-031 retiró horarios y R11 retiró asignaciones diarias |
| ADR-028 | Validación diaria y respaldo offline | Asignación diaria histórica; respaldo evolucionó a placa verificada por UID técnico y día de Lima |
| ADR-029 | Minimización de datos y Crashlytics | Vigente |
| ADR-030 | Tolerancia a timestamps futuros | Vigente; integrada en `main`, validación física pendiente |
| ADR-031 | Asignaciones sin horarios en CENTRAL | Histórica; sustituida por la programación mensual |
| ADR-032 | Cuenta técnica de PILOTO, PIN local y directorio diario | Cuenta y PIN vigentes; vínculo por placa y directorio diario sustituidos. Ver [evolución R11](adr-032.md). |
| ADR-033 | Historial permanente de recorridos de PULSO | Vigente; publicado y validado en producción el 05/12/2026. |
| ADR-034 | Preferencias de cuenta y preferencias del dispositivo | Vigente; validación de actualización y coexistencia con `1.2.1` pendiente. |
| ADR-035 | Integración local de CRONO en CENTRAL | Vigente en local; implementación y validación en `feat/crono-central`; control publicado no habilitado y T08.2 pendiente. |

## 4. Decisiones

**[ADR-003–011: fundamentos del ecosistema](adr-003-011.md)**

### ADR-003: Desactivación de persistencia local en Firebase

[Consultar sección](adr-003-011.md#adr-003-desactivación-de-persistencia-local-en-firebase).

### ADR-004: Arquitectura serverless directa (sin backend intermedio)

[Consultar sección](adr-003-011.md#adr-004-arquitectura-serverless-directa-sin-backend-intermedio).

### ADR-005: Manejo de estado con Zustand en lugar de Context o Redux

[Consultar sección](adr-003-011.md#adr-005-manejo-de-estado-con-zustand-en-lugar-de-context-o-redux).

### ADR-006: Separación del ecosistema en dos aplicaciones independientes

[Consultar sección](adr-003-011.md#adr-006-separación-del-ecosistema-en-dos-aplicaciones-independientes).

### ADR-007: Comunicación desacoplada mediante Firebase Realtime Database

[Consultar sección](adr-003-011.md#adr-007-comunicación-desacoplada-mediante-firebase-realtime-database).

### ADR-008: Foreground Service como requisito obligatorio de plataforma

[Consultar sección](adr-003-011.md#adr-008-foreground-service-como-requisito-obligatorio-de-plataforma).

### ADR-009: Autenticación segmentada por roles

[Consultar sección](adr-003-011.md#adr-009-autenticación-segmentada-por-roles).

### ADR-010: Gestión manual del ciclo de vida del tracking

[Consultar sección](adr-003-011.md#adr-010-gestión-manual-del-ciclo-de-vida-del-tracking).

### ADR-011: Instancia secundaria de Firebase Auth para CRUD admin

[Consultar sección](adr-003-011.md#adr-011-instancia-secundaria-de-firebase-auth-para-crud-admin).

**[ADR-012–020: evolución de plataformas, administración y tracking](adr-012-020.md)**

### ADR-012: DriverApp implementada únicamente para Android

[Consultar sección](adr-012-020.md#adr-012-driverapp-implementada-únicamente-para-android).

### ADR-013: Geofencing con Punto Cero Dinámico

[Consultar sección](adr-012-020.md#adr-013-geofencing-con-punto-cero-dinámico).

### ADR-014: Backend propio

[Consultar sección](adr-012-020.md#adr-014-backend-propio).

### ADR-015: Dashboard Web de Monitoreo y Analítica

[Consultar sección](adr-012-020.md#adr-015-dashboard-web-de-monitoreo-y-analítica).

### ADR-016: Migración a listener multi-bus con fallback al primer bus activo

[Consultar sección](adr-012-020.md#adr-016-migración-a-listener-multi-bus-con-fallback-al-primer-bus-activo).

### ADR-017: Migración del panel admin a DriverApp + autorización por auth.uid

[Consultar sección](adr-012-020.md#adr-017-migración-del-panel-admin-a-driverapp--autorización-por-authuid).

### ADR-018: Corrección de inicialización asíncrona de SecondaryApp

[Consultar sección](adr-012-020.md#adr-018-corrección-de-inicialización-asíncrona-de-secondaryapp).

### ADR-019: Heartbeat de presencia en la DriverApp (T4.1)

[Consultar sección](adr-012-020.md#adr-019-heartbeat-de-presencia-en-la-driverapp-t41).

### ADR-020: C4.6 — Estrategia C experimental para MOVIMIENTO/PARADERO

[Consultar sección](adr-012-020.md#adr-020-c46--estrategia-c-experimental-para-movimientoparadero).

**[ADR-021–026: experiencia, autorización y gestión operativa](adr-021-026.md)**

### ADR-021: Splash nativo único (react-native-bootsplash) en lugar de AnimatedSplash

[Consultar sección](adr-021-026.md#adr-021-splash-nativo-único-react-native-bootsplash-en-lugar-de-animatedsplash).

### ADR-022: Desactivación de la funcionalidad "Seguir Bus" en la UserApp

[Consultar sección](adr-021-026.md#adr-022-desactivación-de-la-funcionalidad-seguir-bus-en-la-userapp).

### ADR-023: Autorización de escritura en `/ubicacion_buses` por vínculo uid→DNI (`/choferes_uids`)

[Consultar sección](adr-021-026.md#adr-023-autorización-de-escritura-en-ubicacion_buses-por-vínculo-uiddni-choferes_uids).

### ADR-024: Auditoría mínima en `/asignaciones` (`createdAt` epoch + `createdBy` UID) y semántica de "desactivar"

[Consultar sección](adr-021-026.md#adr-024-auditoría-mínima-en-asignaciones-createdat-epoch--createdby-uid-y-semántica-de-desactivar).

### ADR-025: Migración de la administración a AdminWeb y separación de dominios de correo por rol

[Consultar sección](adr-021-026.md#adr-025-migración-de-la-administración-a-adminweb-y-separación-de-dominios-de-correo-por-rol).

### ADR-026: Separación de "Detener recorrido" y "Cerrar sesión"

[Consultar sección](adr-021-026.md#adr-026-separación-de-detener-recorrido-y-cerrar-sesión).

**[ADR-027–030: asignaciones, diagnóstico y recepción](adr-027-030.md)**

### ADR-027: Asignaciones con múltiples turnos informativos y un solo bus por conductor/fecha

[Consultar sección](adr-027-030.md#adr-027-asignaciones-con-múltiples-turnos-informativos-y-un-solo-bus-por-conductorfecha).

### ADR-028: Validación diaria y respaldo offline acotado de la asignación en BurritoDriverApp

[Consultar sección](adr-027-030.md#adr-028-validación-diaria-y-respaldo-offline-acotado-de-la-asignación-en-burritodriverapp).

### ADR-029: Minimización de datos personales en diagnóstico y limpieza del UID de Crashlytics

[Consultar sección](adr-027-030.md#adr-029-minimización-de-datos-personales-en-diagnóstico-y-limpieza-del-uid-de-crashlytics).

### ADR-030: Tolerancia de cinco minutos para timestamps futuros de recepción (I06-B)

[Consultar sección](adr-027-030.md#adr-030-tolerancia-de-cinco-minutos-para-timestamps-futuros-de-recepción-i06-b).

**[ADR-031: asignaciones sin horarios](adr-031.md)**

### ADR-031: Asignaciones sin horarios en CENTRAL

[Consultar sección](adr-031.md#adr-031-asignaciones-sin-horarios-en-central).

**[ADR-032: cuenta técnica y directorio de PILOTO](adr-032.md)**

### ADR-032: Cuenta técnica de PILOTO, PIN local y directorio diario mínimo

[Consultar sección](adr-032.md#adr-032-cuenta-técnica-de-piloto-pin-local-y-directorio-diario-mínimo).

### ADR-033: Historial permanente de recorridos de PULSO

[Consultar decisión](adr-033.md).

### ADR-034: Preferencias de cuenta y preferencias del dispositivo

[Consultar decisión](adr-034.md).

### ADR-035: Integración local de CRONO en CENTRAL

[Consultar decisión](adr-035.md).

## Referencias

| Documento | Relación |
|-----------|----------|
| [Arquitectura](../architecture/overview.md) | Visión general, flujo de datos, ciclo de vida y componentes. |
| [Esquema Firebase](../architecture/firebase-schema.md) | Estructura de nodos impactada por estas decisiones. |
| [Diagnóstico](../diagnostics/troubleshooting.md) | Problemas derivados de estas decisiones. |
| [Roadmap](../planning/roadmap.md) | Planificación post-MVP y referencias a las ADR planeadas. |
| [Bugs resueltos](../diagnostics/resolved-bugs/) | Bugs resueltos que originaron decisiones arquitectónicas. |
| [README de El Burrito](../../User/README.md) | Configuración y funcionalidad de El Burrito. |
| [README de PILOTO](../../Driver/README.md) | Configuración y funcionalidad de PILOTO. |
| [Reglas de El Burrito](../../User/AGENTS.md) | Instrucciones para asistentes en `User/`. |
| [Reglas de PILOTO](../../Driver/AGENTS.md) | Instrucciones para asistentes en `Driver/`. |
