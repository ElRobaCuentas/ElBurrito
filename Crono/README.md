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
| `collector/` | Recopilación de telemetría para experimentación | Pendiente |
| `storage/` | Persistencia local de observaciones y resultados | Pendiente |
| `tests/` | Pruebas automatizadas del subsistema | Estructura creada |
| `docs/` | Documentación e investigación | Bitácora creada |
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

## Estado actual del desarrollo

Esta etapa establece únicamente las bases estructurales, técnicas y
documentales.

- **Implementado:** estructura de directorios, entorno virtual, metadatos del
  proyecto, exclusión de Git y documentación inicial.
- **No implementado:** recopilador, almacenamiento de telemetría, base SQLite y
  modelo predictivo.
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

## Documentación

La bitácora cronológica de investigación está en
[`docs/BITACORA.md`](docs/BITACORA.md). Es la fuente para elaborar posteriormente
un paper o informe técnico-científico.

## Clasificación de la información

- **Acordado:** decisión tomada y vigente.
- **Propuesto:** idea en evaluación, sin compromiso de implementación.
- **Pendiente:** trabajo reconocido que todavía no se ejecutó.
