# BITÁCORA DE INVESTIGACIÓN — CRONO

Fuente cronológica del diseño, desarrollo, experimentación y resultados de
CRONO. Este documento se conserva en orden de aparición y sirve como base para
elaborar posteriormente un paper o informe técnico-científico.

## Convenciones

- Las fechas se registran en formato ISO 8601 (`AAAA-MM-DD`).
- Cada entrada describe lo ocurrido en su fecha; no se completan datos
  retroactivamente.
- Lo acordado, lo propuesto y lo pendiente se distinguen explícitamente.
- No se registran duraciones, experimentos ni resultados que no hayan sido
  medidos u observados.

---

## 2026-12-05 — Origen conceptual

### Objetivo

Definir el origen, el alcance y las restricciones iniciales de CRONO antes de
implementar cualquier componente.

### Hipótesis

No se formuló una hipótesis experimental en esta fecha. El trabajo fue de
definición conceptual y de preparación del entorno.

### Decisiones acordadas

- Atender la solicitud de los testers sobre tiempos estimados de llegada.
- Adoptar el nombre **CRONO** para el subsistema.
- Seleccionar los **diez paraderos** como destinos fijos del problema.
- Representar al Burrito como un **origen dinámico**, sin asumir un punto de
  partida fijo.
- Descartar la dependencia de la polilínea del recorrido para el futuro modelo.
- Considerar en el diseño horas pico, detenciones variables, atajos y cambios de
  sentido.
- Aprender del comportamiento real mediante telemetría histórica y datos en
  tiempo real.
- Separar obligatoriamente los datos operativos de los datos experimentales.
- Mantener independencia funcional respecto a PULSO.
- Prever una futura integración administrativa con CENTRAL.

### Propuestas

- Combinar telemetría histórica con datos en tiempo real como base del
  aprendizaje.
- Exponer resultados de CRONO en CENTRAL mediante una integración administrativa
  todavía no definida.

### Actividades

- Revisión del contexto del Ecosistema El Burrito y de sus restricciones.
- Verificación del entorno de trabajo: Python 3.13.7, SQLite 3.50.4 y módulo
  `venv` disponible.
- Creación de la rama de trabajo `feat/crono-collector`.
- Definición de la estructura inicial del subsistema.
- Creación del entorno virtual local.
- Redacción de la documentación inicial.

### Duración registrada

No registrada. Esta entrada documenta decisiones de origen, no una sesión de
medición.

### Evidencias

- Estructura de directorios de `Crono/`.
- `pyproject.toml` con metadatos mínimos y sin dependencias externas.
- Entorno virtual `Crono/.venv` con Python 3.13.7.
- Documentación inicial en `Crono/README.md` y esta bitácora.

### Resultados

- Bases estructurales y documentales de CRONO establecidas.
- Sin recopilador, almacenamiento de telemetría ni modelo predictivo
  implementados.

### Limitaciones

- No existen datos de telemetría ni resultados experimentales.
- El contrato de integración con CENTRAL no está definido.
- La separación técnica entre datos operativos y experimentales todavía no está
  implementada.

### Pendientes

- Diseñar y autorizar el recopilador de telemetría.
- Definir el almacenamiento local y su esquema.
- Diseñar el método de aprendizaje y su validación.
- Definir la integración futura con CENTRAL.

---

## Plantilla de entrada

Copiar esta plantilla para cada nueva entrada y completar solo lo que
corresponda. Si un campo no aplica o no fue medido, indicar `No registrado` en
lugar de inventar información.

```markdown
## AAAA-MM-DD — Título de la entrada

### Objetivo

### Hipótesis

### Decisiones

### Actividades

### Duración registrada

### Evidencias

### Resultados

### Limitaciones

### Pendientes
```
