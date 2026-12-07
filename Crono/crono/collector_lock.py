"""Exclusión de escritores de CRONO entre la CLI y el supervisor local."""

import errno
import os
from contextlib import contextmanager
from typing import Iterator

from crono.config import RunConfig


class CollectorLockError(RuntimeError):
    """No se pudo preparar el bloqueo del recopilador."""


class CollectorBusyError(CollectorLockError):
    """Otro recopilador posee el bloqueo de este directorio de datos."""


def _lock_file(descriptor: int) -> None:
    if os.name == "nt":
        import msvcrt

        # El byte puede estar más allá del EOF; no hay que escribir ni truncar.
        msvcrt.locking(descriptor, msvcrt.LK_NBLCK, 1)
    else:
        import fcntl

        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)


@contextmanager
def collection_lock(config: RunConfig) -> Iterator[None]:
    """Reserva ambos modos hasta cerrar el descriptor, sin borrar el archivo."""
    directory = config.storage_path.parent
    try:
        directory.mkdir(parents=True, exist_ok=True)
        handle = (directory / ".collector.lock").open("a+b", buffering=0)
    except OSError as exc:
        raise CollectorLockError("No se pudo abrir el bloqueo de CRONO.") from exc

    with handle:
        try:
            handle.seek(0)
        except OSError as exc:
            raise CollectorLockError("No se pudo preparar el bloqueo de CRONO.") from exc
        try:
            _lock_file(handle.fileno())
        except OSError as exc:
            if exc.errno in (errno.EACCES, errno.EAGAIN):
                raise CollectorBusyError("Ya se está recopilando en este directorio.") from exc
            raise CollectorLockError("No se pudo bloquear el directorio de CRONO.") from exc
        yield
