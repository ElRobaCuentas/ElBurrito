# CRONO

Subsistema del Ecosistema El Burrito dedicado a aprender del comportamiento real
del transporte universitario y a estimar los tiempos de llegada a sus diez
paraderos.

## Propósito

CRONO busca producir estimaciones de tiempo de llegada a partir del
comportamiento observado del Burrito, no de una geometría de recorrido asumida.
El objetivo final es que la comunidad universitaria disponga de referencias de
llegada más realistas, considerando las condiciones variables del tránsito.

## Relación con el Ecosistema El Burrito

CRONO vive en el directorio `Crono/` del monorepo, pero es un subsistema con
ciclo, dependencias y despliegue propios. Su existencia no modifica el
comportamiento de User, Driver, AdminWeb, PULSO ni FirebaseLab.

- **Acordado:** CRONO no altera el código ni la configuración de Firebase de los
  productos existentes.
- **Propuesto:** una futura integración administrativa con CENTRAL para exponer
  resultados o supervisar el sistema.
- **Pendiente:** definir el contrato de integración, los permisos y el modo de
  consumo de resultados.

## Independencia respecto a PULSO

PULSO observa recorridos en curso y presenta información operativa en tiempo
real. CRONO aprende de telemetría histórica y experimental para producir
estimaciones. Ambos pueden compartir origen de datos en el futuro, pero no
comparten responsabilidades, almacenamiento ni ciclo de vida.

- **Acordado:** los datos operativos de PULSO no se mezclan con los datos
  experimentales de CRONO.
- **Pendiente:** definir si CRONO consumirá telemetría derivada de la operación y
  bajo qué condiciones de separación.

## Responsabilidades previstas

| Directorio | Responsabilidad | Estado |
|------------|-----------------|--------|
| `crono/` | Configuración validada, fuentes y contrato de sesiones | Implementado |
| `collector/` | Recopilación de telemetría para experimentación | Pendiente |
| `storage/` | Persistencia local de observaciones y resultados | Pendiente |
| `tests/` | Pruebas de configuración y contrato de sesiones | Implementado |
| `docs/` | Documentación e investigación | README y bitácora |
| `data/` | Datos locales de trabajo, excluidos de Git | Estructura creada |

## Arquitectura conceptual

El Burrito se modela como un **origen dinámico**: su posición cambia y no se
asume un recorrido fijo. Los **diez paraderos** se modelan como **destinos
fijos**. La estimación de llegada se aprende del comportamiento observado.

```
Telemetría histórica + datos en tiempo real
                  │
                  ▼
        Aprendizaje y estimación        (pendiente)
                  │
                  ▼
   Tiempo estimado de llegada a cada paradero
```

- **Acordado:** el modelo no depende de la polilínea del recorrido.
- **Acordado:** deben considerarse horas pico, detenciones variables, atajos y
  cambios de sentido.
- **Propuesto:** combinar telemetría histórica con datos en tiempo real.
- **Pendiente:** diseñar las variables, el almacenamiento, el método de
  aprendizaje y la validación experimental.

## Modos de ejecución y aislamiento (T04)

CRONO exige una selección explícita de modo. No existe un modo predeterminado ni
un fallback automático entre entornos.

| Modo | Fuente | Almacenamiento previsto | Clasificación |
|------|--------|-------------------------|---------------|
| Operativo | RTDB de producción | `data/operativo.db` | Operativa |
| Experimental | FirebaseLab local | `data/experimental.db` | Experimental |

### Fuentes verificadas

- Producción: `https://burritounmsm-default-rtdb.firebaseio.com`, namespace
  `burritounmsm-default-rtdb` (tomado de `AdminWeb/README.md`).
- Experimental: `https://demo-el-burrito-i03i04.firebaseio.com`, namespace
  `demo-el-burrito-i03i04`, emulador RTDB `127.0.0.1:9000` (tomado de
  `FirebaseLab/firebase.json` y `Driver/android/app/build.gradle` con
  `pilotLab`).

Ambos modos leen exclusivamente `/ubicacion_buses`. En esta etapa no se abren
conexiones ni se usan credenciales.

### Reglas implementadas

| Regla | Implementación |
|-------|----------------|
| R01 | `resolve_config()` exige el modo como argumento obligatorio. |
| R02 | `None`, cadena vacía o modo desconocido se rechazan; no hay valor por defecto. |
| R03 | Cada modo deriva su único archivo de almacenamiento canónico. |
| R04 | Fuente, namespace, endpoint, puerto, clasificación y almacenamiento deben coincidir con el modo. |
| R05 | `RunConfig` y `SourceIdentity` son `dataclass(frozen=True)`. |
| R06 | `read_only=True` y ruta de lectura fija `/ubicacion_buses`; no hay clientes de escritura ni HTTP. |
| R07 | Solo una sesión operativa con estado `aceptada` es elegible para entrenamiento. |
| R08 | `fallback_allowed=False`; una fuente experimental nunca se sustituye por producción. |

Las rutas se resuelven desde la ubicación del paquete, no desde el directorio de
ejecución. Las rutas equivalentes se normalizan y se comparan contra el destino
canónico; un intento de apuntar al archivo del otro modo se rechaza.

### Uso mínimo

```python
from crono import resolve_config

config = resolve_config("operativo")  # o "experimental"
```

`resolve_config()` sin argumento, con `None` o con un modo desconocido falla; no
hay valor por defecto.

### Contrato de sesiones

`CollectionSession` identifica una futura sesión con identificador, modo,
fuente, inicio con zona horaria, clasificación y estado de validación. El estado
inicial es `pendiente`. La elegibilidad para entrenamiento productivo se calcula
así:

| Modo | Estado | Elegible |
|------|--------|----------|
| Operativo | `pendiente` | No |
| Operativo | `aceptada` | Sí |
| Operativo | `excluida` | No |
| Experimental | Cualquiera | No |

### Ubicación de los módulos

La configuración y el contrato de sesiones viven en el paquete `crono/`, no en
`collector/` ni en `storage/`. Son reglas transversales que deben validarse
antes de cualquier recopilación o persistencia; separarlas evita que la futura
lógica de recopilación controle su propio aislamiento.

### Garantías y límites de T04

- **Comprobado por código:** validación de modo, fuente, endpoint, namespace,
  puerto, almacenamiento, inmutabilidad y elegibilidad.
- **Pendiente:** que el recopilador use obligatoriamente `RunConfig`, que SQLite
  separe físicamente ambas bases, que las reglas de Firebase restrinjan la
  lectura y que el pipeline de entrenamiento aplique la elegibilidad.

## Estado actual del desarrollo

T04 cierra la configuración y las validaciones de aislamiento. Todavía no existe
recopilación ni persistencia real.

- **Implementado:** estructura de directorios, entorno virtual, metadatos,
  exclusión de Git, documentación, modos operativo/experimental, validación de
  fuentes y almacenamiento, contrato de sesiones y pruebas unitarias.
- **No implementado:** recopilador, almacenamiento SQLite, telemetría y modelo
  predictivo.
- **No instalado:** ninguna dependencia externa. El proyecto usa solo la
  biblioteca estándar de Python.

## Restricciones y decisiones aprobadas

- No modificar User, Driver, AdminWeb, PULSO ni FirebaseLab.
- No modificar las reglas de Firebase.
- No conectarse a Firebase de producción.
- No usar la polilínea como dependencia del futuro modelo.
- No recopilar datos personales.
- No mezclar datos operativos y experimentales.
- No implementar mecanismos de predicción o entrenamiento en esta etapa.
- No desplegar servicios.
- No instalar Pandas, NumPy, Scikit-learn ni otras dependencias externas.
- Mantener los cambios limitados al directorio `Crono/`.

## Entorno virtual en Windows

El entorno se crea con Python 3.13 y se ubica en `Crono/.venv`.

```powershell
cd C:\Burrito\Crono
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python --version
python -c "import sqlite3; print(sqlite3.sqlite_version)"
```

Para salir del entorno:

```powershell
deactivate
```

Si PowerShell bloquea la activación, ejecutar una vez en la sesión actual:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

## Pruebas

Desde `Crono/`:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Las pruebas no requieren Firebase, emuladores ni conexión de red.

## Documentación

La bitácora cronológica de investigación está en
[`docs/BITACORA.md`](docs/BITACORA.md). Es la fuente para elaborar posteriormente
un paper o informe técnico-científico.

## Clasificación de la información

- **Acordado:** decisión tomada y vigente.
- **Propuesto:** idea en evaluación, sin compromiso de implementación.
- **Pendiente:** trabajo reconocido que todavía no se ejecutó.
