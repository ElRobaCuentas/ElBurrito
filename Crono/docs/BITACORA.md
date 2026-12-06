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

## 2026-12-05 — T04: Aislamiento operativo y experimental

### Objetivo

Implementar la configuración, las validaciones y el contrato de sesiones que
separan las futuras recopilaciones operativas de las experimentales.

### Hipótesis de diseño

Si el modo, la fuente, la clasificación y el almacenamiento se validan y
congelan antes de abrir una sesión, una sesión experimental no puede alcanzar
producción ni el archivo operativo. Esta hipótesis se comprueba con pruebas
unitarias, no con datos reales.

### Problema y decisiones

- **Contaminación:** mezclar datos experimentales con operativos invalidaría
  cualquier aprendizaje productivo. Un desplazamiento personal, una simulación
  o una prueba controlada no representan la operación real del Burrito.
- **Separación:** cada modo tiene una única fuente y un único archivo. Las
  sesiones operativas usan RTDB de producción y `data/operativo.db`; las
  experimentales usan FirebaseLab y `data/experimental.db`.
- **Reutilización:** se aprovecha FirebaseLab (`demo-el-burrito-i03i04`,
  emulador RTDB `127.0.0.1:9000`) y la variante `pilotLab` de PILOTO como
  referencia, sin modificarlos.
- **Sin fallback:** si falta o no coincide la configuración experimental, se
  rechaza la ejecución; no se conecta a producción.
- **Solo lectura:** el contrato fija `read_only=True` y la ruta
  `/ubicacion_buses`; no se implementaron clientes HTTP.
- **Elegibilidad:** el estado inicial es `pendiente`. Solo una sesión operativa
  `aceptada` es elegible para entrenamiento; una experimental nunca lo es.
- **Ubicación:** la configuración y el contrato viven en el paquete `crono/`,
  separados de `collector/` y `storage/`.

### Actividades

- Inspección de `Crono/`, `FirebaseLab/README.md`, `FirebaseLab/firebase.json`,
  el contrato `/ubicacion_buses` y la configuración `pilotLab` de PILOTO.
- Creación de `crono/config.py`, `crono/session.py` y `crono/__init__.py`.
- Implementación de las reglas R01–R08 y del contrato de sesiones.
- Redacción de 28 pruebas unitarias con `unittest`.
- Actualización de este registro y del `README.md`.

### Duración registrada

No registrada para la tarea. La última ejecución de la suite informó 0.042 s;
ese valor mide solo las pruebas, no la sesión de trabajo.

### Evidencias

- Comando: `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`.
- Resultado: `Ran 28 tests in 0.042s` y `OK`.
- Sin bases SQLite creadas, sin conexiones de red y sin dependencias externas.
- `git diff --check` sin errores.

### Resultados

- Modos operativo y experimental definidos y mutuamente excluyentes.
- Fuentes, endpoints, namespace, puerto y almacenamiento validados.
- Configuración inmutable y sin fallback automático.
- Elegibilidad de entrenamiento restringida a sesiones operativas aceptadas.

### Limitaciones

- El recopilador todavía no existe; que use `RunConfig` es una garantía
  pendiente.
- SQLite no está implementado; la separación física de bases es una garantía
  pendiente.
- La elegibilidad no se persiste ni se aplica todavía en un pipeline de
  entrenamiento.
- Las reglas de Firebase no se modificaron; el aislamiento de lectura depende de
  la futura implementación del cliente.
- El endpoint productivo se tomó de la configuración documentada del
  repositorio; no se verificó contra un servicio en vivo.

### Pendientes

- T05: almacenamiento SQLite, sin iniciar.
- Integrar `RunConfig` en el futuro recopilador.
- Definir la persistencia y aprobación administrativa de sesiones.
- Aplicar la elegibilidad en el pipeline de entrenamiento.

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
