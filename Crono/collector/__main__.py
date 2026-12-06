"""CLI del recopilador CRONO."""

from __future__ import annotations

import argparse
import sys

from crono.config import ConfigurationError, ExecutionMode, resolve_config
from storage import StorageError

from collector.run import run_collector


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="collector",
        description="Recopilador de telemetría de CRONO (solo lectura).",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    collect = subparsers.add_parser(
        "collect",
        help="Recopila telemetría de la fuente del modo indicado.",
    )
    collect.add_argument(
        "--mode",
        required=True,
        choices=[mode.value for mode in ExecutionMode],
        help="Entorno de ejecución: operativo o experimental.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    if args.command != "collect":
        parser.error("Comando no soportado.")
    try:
        config = resolve_config(args.mode)
    except ConfigurationError as exc:
        print(f"Error de configuración: {exc}", file=sys.stderr)
        return 2
    try:
        summary = run_collector(config)
    except KeyboardInterrupt:
        print("Recopilación interrumpida.", file=sys.stderr)
        return 130
    except StorageError as exc:
        print(f"Error de almacenamiento: {exc}", file=sys.stderr)
        for note in getattr(exc, "__notes__", ()):
            print(note, file=sys.stderr)
        return 1
    print(
        f"Sesión {summary.session_id} cerrada ({summary.stopped_reason}). "
        f"Observaciones: {summary.telemetry_inserted}; "
        f"duplicados: {summary.duplicates}; descartes: {summary.invalid}; "
        f"reconexiones recuperadas: {summary.resumed}."
    )
    if summary.stopped_reason in ("stopped", "interrupted"):
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
