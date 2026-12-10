param(
    [string]$Python = 'python.exe',
    [string]$ShortcutPath = (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'CENTRAL local.lnk')
)

$ErrorActionPreference = 'Stop'
$pythonCommand = @(Get-Command $Python -CommandType Application -ErrorAction SilentlyContinue)[0]
if (!$pythonCommand) { throw 'No se encontró Python. Instale Python 3.13 o posterior con Tcl/Tk.' }
$probe = @'
import sys
from pathlib import Path
if sys.version_info < (3, 13):
    raise SystemExit(1)
import tkinter
sys.stdout.buffer.write(str(Path(sys.executable).with_name('pythonw.exe')).encode('utf-8'))
'@
$previousEncoding = [Console]::OutputEncoding
try {
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    $pythonw = & $pythonCommand.Source -I -c $probe
    if ($LASTEXITCODE -ne 0 -or !$pythonw -or !(Test-Path -LiteralPath $pythonw -PathType Leaf)) {
        throw 'Se requiere Python 3.13 o posterior con Tkinter y pythonw.exe de la misma instalación.'
    }
} finally {
    [Console]::OutputEncoding = $previousEncoding
}

$launcher = Join-Path $PSScriptRoot 'launch_central.pyw'
if (!(Test-Path -LiteralPath $launcher -PathType Leaf)) { throw 'No se encontró launch_central.pyw.' }
$linkPath = [IO.Path]::GetFullPath($ShortcutPath)
if ([IO.Path]::GetExtension($linkPath) -ine '.lnk') { throw 'La ruta del acceso directo debe terminar en .lnk.' }
if (!(Test-Path -LiteralPath (Split-Path -Parent $linkPath) -PathType Container)) {
    throw 'La carpeta de destino del acceso directo no existe.'
}
if (Test-Path -LiteralPath $linkPath) { throw 'Ya existe un archivo en la ruta elegida. Elija otro destino.' }

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($linkPath)
$shortcut.TargetPath = $pythonw
$shortcut.Arguments = '"' + $launcher + '"'
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = 'Abre CENTRAL y el servicio local de CRONO'
$shortcut.Save()
$linkPath
