#requires -Version 5.1
<#
.SYNOPSIS
Verifica la firma release de un APK de PILOTO.
.DESCRIPTION
Localiza apksigner en el Android SDK configurado y exige una firma valida, un
unico firmante y el certificado oficial de PILOTO. No lee keystores ni
contrasenas. Devuelve 0 solo si todas las comprobaciones pasan.
.PARAMETER ApkPath
Ruta del APK a verificar.
.PARAMETER ApkSignerPath
Ruta opcional a apksigner.bat. Si se omite, se busca en ANDROID_HOME,
ANDROID_SDK_ROOT o LOCALAPPDATA\Android\Sdk.
.EXAMPLE
.\scripts\verify-piloto-signature.ps1 -ApkPath .\piloto-v1.2.0.apk
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$ApkPath,
    [string]$ApkSignerPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$officialSha256 = '8aa2d8a623e5e2aa4c83f0101a60f8ed40bff426c2eac26c249cb7e061b0fd68'

function Stop-Verification([string]$Message) {
    [Console]::Error.WriteLine("ERROR: $Message")
    exit 1
}

function Resolve-ApkSigner([string]$ExplicitPath) {
    if ($ExplicitPath) {
        if (-not (Test-Path -LiteralPath $ExplicitPath -PathType Leaf)) {
            Stop-Verification "No existe apksigner en '$ExplicitPath'."
        }
        return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }

    $defaultRoot = $null
    if ($env:LOCALAPPDATA) {
        $defaultRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
    }
    $roots = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, $defaultRoot) |
        Where-Object { $_ -and (Test-Path -LiteralPath $_) }

    foreach ($root in $roots) {
        $buildTools = Join-Path $root 'build-tools'
        if (-not (Test-Path -LiteralPath $buildTools -PathType Container)) { continue }
        $versions = Get-ChildItem -LiteralPath $buildTools -Directory | Sort-Object -Property @{
            Expression = { try { [version]$_.Name } catch { [version]'0.0' } }
        } -Descending
        foreach ($version in $versions) {
            foreach ($name in @('apksigner.bat', 'apksigner')) {
                $candidate = Join-Path $version.FullName $name
                if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
            }
        }
    }
    return $null
}

if (-not (Test-Path -LiteralPath $ApkPath -PathType Leaf)) {
    Stop-Verification "No existe el APK '$ApkPath'."
}
$apk = (Resolve-Path -LiteralPath $ApkPath).Path

$apksigner = Resolve-ApkSigner $ApkSignerPath
if (-not $apksigner) {
    Stop-Verification 'No se encontro apksigner. Configure ANDROID_HOME o use -ApkSignerPath.'
}

$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    $lines = & $apksigner verify --verbose --print-certs $apk 2>&1 | ForEach-Object { "$_" }
    $exitCode = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $previousPreference
}
$report = $lines -join [Environment]::NewLine

if ($exitCode -ne 0) {
    Stop-Verification "apksigner rechazo el APK (codigo $exitCode).`n$report"
}

$signersMatch = [regex]::Match($report, '(?m)^Number of signers:\s*(\d+)\s*$')
if (-not $signersMatch.Success) {
    Stop-Verification "No se pudo leer el numero de firmantes.`n$report"
}
$signerCount = [int]$signersMatch.Groups[1].Value
if ($signerCount -ne 1) {
    Stop-Verification "El APK tiene $signerCount firmantes; se exige exactamente uno."
}

$certMatch = [regex]::Match($report, '(?m)^Signer #1 certificate SHA-256 digest:\s*([0-9a-fA-F]{64})\s*$')
if (-not $certMatch.Success) {
    Stop-Verification "No se pudo leer el certificado del firmante.`n$report"
}
$certificate = $certMatch.Groups[1].Value.ToLowerInvariant()
if ($certificate -cne $officialSha256) {
    Stop-Verification "El certificado no coincide con el oficial.`nEsperado: $officialSha256`nObtenido: $certificate"
}

$apkSha256 = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash
Write-Output 'Firma valida: un firmante y certificado oficial.'
Write-Output "Certificado SHA-256: $certificate"
Write-Output "APK SHA-256: $apkSha256"
exit 0
