"""Entrada gráfica del acceso directo de CENTRAL local."""

import ctypes
import os
import sys
import webbrowser
from queue import Empty, SimpleQueue
from threading import Thread


TITLE = "CENTRAL local · CRONO"


def native_error(message):
    ctypes.windll.user32.MessageBoxW(None, message, TITLE, 0x10)


def show_window(tk, messagebox, LocalCentral, LaunchError, api_port_from, check_prerequisites):
    root = tk.Tk()
    root.title(TITLE)
    root.resizable(False, False)
    panel = tk.Frame(root, padx=20, pady=16)
    panel.pack()
    status = tk.StringVar(value="Comprobando requisitos e iniciando los servicios…")
    tk.Label(panel, textvariable=status, width=49, wraplength=365, justify="left").pack(pady=(0, 12))
    messages = SimpleQueue()
    central = None
    phase = "starting"

    def start():
        try:
            api_port = api_port_from(os.environ.get("CRONO_API_ORIGIN"))
            service = LocalCentral(check_prerequisites(), api_port=api_port)
            service.start()
            messages.put(("ready", service))
        except LaunchError as error:
            messages.put(("error", str(error)))
        except Exception:
            messages.put(("error", "No se pudieron iniciar los servicios locales. Revise la instalación."))

    def open_browser():
        if phase != "ready" or not central.available():
            return
        try:
            if webbrowser.open(central.origin):
                return
        except OSError:
            pass
        messagebox.showinfo(TITLE, f"Abra esta dirección en su navegador: {central.origin}", parent=root)

    def stop():
        try:
            messages.put(("closed", central.close()))
        except Exception:
            messages.put(("close_error", "No se pudo completar la salida. No se confirmó el cierre de CRONO."))

    def request_exit():
        nonlocal phase
        if phase in ("starting", "closing"):
            return
        if central is None:
            root.destroy()
            return
        warning = ("Hay una recopilación activa. Se solicitará su detención y se esperará su cierre."
                   if central.active() else
                   "Se cerrarán los servicios locales. Si hay un inicio en curso, se detendrá de forma ordenada.")
        if not messagebox.askyesno(TITLE, warning + "\n\n¿Desea salir?", parent=root):
            return
        phase = "closing"
        status.set("Cerrando servicios. Si CRONO está recopilando, el cierre puede tardar alrededor de un minuto…")
        reopen.config(state="disabled")
        exit_button.config(state="disabled")
        Thread(target=stop, name="central-shutdown").start()

    def poll():
        nonlocal central, phase
        try:
            event, detail = messages.get_nowait()
        except Empty:
            if phase == "ready" and not central.available():
                phase = "failed"
                status.set("Un servicio local dejó de responder. Use Salir para cerrar los servicios restantes.")
                reopen.config(state="disabled")
            root.after(150, poll)
            return

        if event == "closed" or event == "close_error":
            if event == "close_error":
                messagebox.showerror(TITLE, detail, parent=root)
            elif detail:
                messagebox.showwarning(TITLE, "El servicio terminó, pero no se confirmó el cierre de la recopilación.",
                                       parent=root)
            root.destroy()
            return
        exit_button.config(state="normal")
        if event == "ready":
            central = detail
            phase = "ready"
            status.set(f"CENTRAL disponible en {central.origin}\nCerrar el navegador no detiene CRONO.")
            reopen.config(state="normal")
            open_browser()
        else:
            phase = "failed"
            status.set(detail)
        root.after(150, poll)

    reopen = tk.Button(panel, text="Abrir CENTRAL", command=open_browser, state="disabled")
    reopen.pack(side="left")
    exit_button = tk.Button(panel, text="Salir", command=request_exit, state="disabled")
    exit_button.pack(side="right")
    root.protocol("WM_DELETE_WINDOW", request_exit)
    Thread(target=start, name="central-startup").start()
    root.after(150, poll)
    root.mainloop()


def main():
    if sys.platform != "win32":
        return 1
    if sys.version_info < (3, 13):
        native_error("Se requiere Python 3.13 o posterior.")
        return 1
    try:
        import tkinter as tk
        from tkinter import messagebox
    except (ImportError, OSError):
        native_error("No se encontró Tkinter. Habilite Tcl/Tk en la instalación de Python.")
        return 1

    try:
        from local_service.launcher import LocalCentral, LaunchError, api_port_from, check_prerequisites, single_instance
    except (ImportError, OSError):
        native_error("No se pudo cargar CRONO. Mantenga el lanzador dentro de la carpeta Crono del repositorio.")
        return 1
    try:
        with single_instance():
            show_window(tk, messagebox, LocalCentral, LaunchError, api_port_from, check_prerequisites)
    except tk.TclError:
        native_error("No se pudo abrir la ventana de CENTRAL. Revise Tcl/Tk en la instalación de Python.")
        return 1
    except LaunchError as error:
        native_error(str(error))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
